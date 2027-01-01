package com.noteforge.zhishu

import android.animation.ValueAnimator
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PointF
import android.graphics.RectF
import android.graphics.pdf.PdfRenderer
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.LruCache
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.animation.DecelerateInterpolator
import android.widget.OverScroller
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.sqrt

/**
 * Hardware-accelerated native infinite handwriting + continuous PDF canvas for NoteForge (知枢).
 * - Instant finger panning by default (no need to tap with stylus first!)
 * - Non-blocking background PDF page rendering (single-thread executor + LRU cache)
 * - Native OverScroller fling inertia + smooth animated double-tap zoom
 * - Full stylus support: pressure curve, hover nib cursor, tail eraser, configurable barrel button
 * - Rich persisted preferences via SharedPreferences
 */
class InkCanvasView(
  context: Context,
  private val docId: String,
  private var pageNumber: Int,
  private val pdfPath: String? = null,
  private val onScaleChanged: (Float) -> Unit,
  private val onHistoryChanged: (canUndo: Boolean, canRedo: Boolean) -> Unit,
  private val onToolChanged: (Tool) -> Unit = {},
  private val onPalmModeChanged: (stylusActive: Boolean) -> Unit = {},
  private val onPdfMetaChanged: (currentPage: Int, totalPages: Int) -> Unit = { _, _ -> },
) : View(context) {

  enum class Tool { PEN, HIGHLIGHTER, ERASER }
  enum class PaperStyle { GRID, DOTS, RULED, BLANK }
  enum class GridSpacing(val worldStep: Float) { COMPACT(32f), NORMAL(48f), WIDE(68f) }
  enum class PressureMode { OFF, SOFT, NORMAL, SHARP }
  enum class FingerMode { PAN, DRAW }
  enum class DoubleTapAction { FIT_SCREEN, ZOOM, TOGGLE_ERASER, NONE }
  enum class StylusButtonAction { ERASER, HIGHLIGHTER, PAN, TOGGLE_ERASER }

  data class InkPoint(val x: Float, val y: Float, val p: Float)
  data class InkStroke(
    val tool: Tool,
    val color: Int,
    val baseWidth: Float,
    val points: MutableList<InkPoint>,
  )
  private data class DesktopAnnotation(
    val id: String,
    val pageNumber: Int,
    val annoType: String,
    val color: Int,
    val width: Float,
    val points: List<Pair<Float, Float>>,
    val rects: List<RectF>,
  )

  /**
   * Layer 2 of the two-layer PDF renderer: a viewport-local hi-res tile.
   * - Covers only the intersection of the visible screen area (outset 15% on each
   *   side) with one page, rendered at 1:1 screen pixels so zoomed formulas stay crisp.
   * - [worldRect] is the exact world-space rectangle this tile maps onto, so onDraw
   *   overlays it on the base bitmap with pixel-perfect registration; during a pinch
   *   gesture the old tile still tracks [worldRect] without misalignment, and the
   *   gesture-settled pass seamlessly swaps in a tile rendered at the new zoom.
   */
  private data class HiResTile(
    val pageIndex: Int,
    val worldRect: RectF,
    val scaleAtRender: Float,
    val bitmap: Bitmap,
  )

  /** In-flight viewport tile request (UI-thread bookkeeping only). */
  private data class HiResRequest(
    val token: Int,
    val clip: RectF,
    val scale: Float,
  )

  private val prefs = context.getSharedPreferences(PREFS_INK, Context.MODE_PRIVATE)

  private var activeTool: Tool = Tool.PEN
  private var activeColor: Int = Color.parseColor("#142238")
  private var activeWidth: Float = 4f

  // --- User-configurable settings (all persisted immediately) ---
  var fingerMode: FingerMode = readEnum("finger_mode", FingerMode.PAN)
    set(value) {
      field = value
      prefs.edit().putString("finger_mode", value.name).apply()
    }

  var paperStyle: PaperStyle = readEnum("paper_style", PaperStyle.GRID)
    set(value) {
      field = value
      prefs.edit().putString("paper_style", value.name).apply()
      invalidate()
    }

  var gridSpacing: GridSpacing = readEnum("grid_spacing", GridSpacing.NORMAL)
    set(value) {
      field = value
      prefs.edit().putString("grid_spacing", value.name).apply()
      invalidate()
    }

  var pressureMode: PressureMode = readEnum("pressure_mode", PressureMode.NORMAL)
    set(value) {
      field = value
      prefs.edit().putString("pressure_mode", value.name).apply()
      invalidate()
    }

  var doubleTapAction: DoubleTapAction = readEnum("double_tap_action", DoubleTapAction.TOGGLE_ERASER)
    set(value) {
      field = value
      prefs.edit().putString("double_tap_action", value.name).apply()
    }

  var doubleTapZoomFactor: Float = prefs.getFloat("double_tap_zoom", 2.2f).coerceIn(1.5f, 3.5f)
    set(value) {
      field = value.coerceIn(1.5f, 3.5f)
      prefs.edit().putFloat("double_tap_zoom", field).apply()
    }

  var stylusButtonAction: StylusButtonAction =
    readEnum("stylus_button_action", StylusButtonAction.ERASER)
    set(value) {
      field = value
      prefs.edit().putString("stylus_button_action", value.name).apply()
    }

  var hoverCursorEnabled: Boolean = prefs.getBoolean("hover_cursor", true)
    set(value) {
      field = value
      prefs.edit().putBoolean("hover_cursor", value).apply()
      invalidate()
    }

  var pdfFitMarginRatio: Float = prefs.getFloat("pdf_fit_ratio", 0.88f).coerceIn(0.75f, 1.0f)
    set(value) {
      field = value.coerceIn(0.75f, 1.0f)
      prefs.edit().putFloat("pdf_fit_ratio", field).apply()
      if (pdfRenderer != null) {
        fitPdfToWidth()
        invalidate()
      }
    }

  private inline fun <reified E : Enum<E>> readEnum(key: String, fallback: E): E {
    val raw = prefs.getString(key, fallback.name) ?: return fallback
    return try {
      enumValueOf<E>(raw)
    } catch (_: Exception) {
      fallback
    }
  }

  // Infinite world transform: screen = world * scale + (offsetX, offsetY)
  private var scale = 1.0f
  private var offsetX = 0f
  private var offsetY = 0f
  private var initialFitDone = false

  // Smooth scrolling & zoom animations
  private val scroller = OverScroller(context)
  private var lastFlingX = 0
  private var lastFlingY = 0
  private var zoomAnimator: ValueAnimator? = null

  private val strokes = mutableListOf<InkStroke>()
  private val redoStack = mutableListOf<InkStroke>()
  private var liveStroke: InkStroke? = null
  @Volatile
  private var desktopAnnotations: List<DesktopAnnotation> = emptyList()
  private val desktopHighlightPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.FILL
  }
  private val desktopStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }
  private val desktopPathTmp = Path()

  // Hover nib preview cursor (for stylus hovering above the tablet glass)
  private var hoverVisible = false
  private var hoverX = 0f
  private var hoverY = 0f

  // Continuous vertical PDF state with non-blocking background rendering
  private val pdfExecutor = Executors.newSingleThreadExecutor()
  private val pdfLock = Any()
  private var pdfDescriptor: ParcelFileDescriptor? = null
  private var pdfRenderer: PdfRenderer? = null
  private var pdfPageCount = 0
  private val pageTops = mutableListOf<Float>()
  private val pageHeights = mutableListOf<Float>()
  private val pageWidthWorld = 1000f
  private val pageGapWorld = 36f
  private val defaultAspect = 1.414f
  private val pageRectTmp = RectF()
  private val pendingPages = mutableSetOf<Int>()
  // Two-layer PDF rendering budget:
  // - Layer 1 (bitmapCache): whole-page base bitmap used as the zero-white-flash
  //   backdrop while panning/pinching. It only needs fit-to-width 1:1 clarity (never
  //   scaled up to 5000px for zoom), so a single page may take up to 1/3 of the cache
  //   budget. With android:largeHeap="true" the heap is typically >= 512 MB, giving a
  //   ~42 MB per-page cap — enough for fitWidth 1:1 on high-res tablets.
  // - Layer 2 (hiResTiles): viewport-local tiles rendered on demand at the current
  //   zoom, each hard-capped at ~6M px (~24 MB ARGB_8888) and at most 2 pages alive.
  private val bitmapCacheBudgetBytes: Int = run {
    val maxHeap = Runtime.getRuntime().maxMemory()
    (maxHeap / 4L).coerceIn(24L * 1024 * 1024, 160L * 1024 * 1024).toInt()
  }
  private val maxPageBitmapBytes: Int = (bitmapCacheBudgetBytes / 3).coerceAtLeast(10 * 1024 * 1024)
  /** Max pixels (not bytes) for one viewport tile; 6M px * 4 B ≈ 24 MB, scaled down on small heaps. */
  private val maxHiResTilePixels: Int = {
    val maxHeap = Runtime.getRuntime().maxMemory()
    (maxHeap / 64L).coerceIn(1_500_000L, 6_000_000L).toInt()
  }()
  private val bitmapCache = object : LruCache<Int, Bitmap>(bitmapCacheBudgetBytes) {
    override fun sizeOf(key: Int, value: Bitmap): Int = value.byteCount
  }
  private val renderTokens = mutableMapOf<Int, Int>()
  private var nextRenderToken = 0
  private val hiResRefreshRunnable = Runnable { refreshVisiblePdfResolution() }

  // Layer 2 state. UI-thread confined: onDraw / refresh / post callbacks / closePdf all
  // run on the main thread, so a tile is replaced only after the new bitmap is ready and
  // the old one is recycled at that moment — onDraw can never observe a recycled bitmap.
  private val hiResTiles = mutableMapOf<Int, HiResTile>()
  private val hiResTileStamps = mutableMapOf<Int, Long>()
  private var hiResTileClock = 0L
  private val hiResPending = mutableMapOf<Int, HiResRequest>()
  private val hiResRequestToken = mutableMapOf<Int, Int>()
  private var nextHiResToken = 0
  /** True after an OverScroller fling started, until computeScroll() observes it finished. */
  private var flingActive = false

  // Stylus & gesture state
  private var stylusDetected = false
  private var isPanning = false
  private var activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
  private var lastPanX = 0f
  private var lastPanY = 0f
  private var panStartX = 0f
  private var panStartY = 0f
  private var panAxisLockedY = false
  private var panHorizontalUnlocked = false
  private val density: Float = context.resources.displayMetrics.density
  private fun dpToPx(dp: Float): Float = dp * density
  /** Horizontal travel (px) a sideways drag must exceed before the PDF starts moving sideways. */
  private val horizontalDeadzonePx: Float get() = dpToPx(24f)
  /** Vertical travel (px) that locks the current gesture to vertical scrolling only. */
  private val verticalLockPx: Float get() = dpToPx(14f)
  /** Extra slack (px) beyond the page edge when the page is wider than the viewport. */
  private val pdfPanEdgeSlackPx: Float get() = dpToPx(12f)
  private var lastFocalX = 0f
  private var lastFocalY = 0f
  private var lastReportedPage = 1

  private val bgColor = Color.parseColor("#FCFAF5")
  private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.argb(18, 20, 34, 56)
    strokeWidth = 1.3f
    style = Paint.Style.STROKE
  }
  private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.argb(46, 20, 34, 56)
    style = Paint.Style.FILL
  }
  private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }
  private val hoverPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = 2f
  }
  private val pdfShadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.argb(26, 20, 34, 56)
    style = Paint.Style.FILL
  }
  private val pdfBgPaint = Paint().apply {
    color = Color.WHITE
    style = Paint.Style.FILL
  }
  /** Shared paint for every PDF bitmap draw (base page + hi-res viewport tile). */
  private val pdfBitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
  private val pathTmp = Path()

  private var doubleTapConsumed = false
  private var lastStrokeCommittedAt = 0L
  private var lastCommittedStrokeWasTap = false

  // Accidental-erase undo: strokes removed by a quick eraser tap can be restored
  // if the user actually meant a double-tap tool switch (within 400ms).
  private var lastEraseBatch = mutableListOf<InkStroke>()
  private var lastEraseAt = 0L

  // Rising-edge detection of stylus barrel buttons while hovering (capacitive double-tap
  // pens often report only buttonState changes in hover events, no key events at all).
  private var lastHoverStylusBtnDown = false

  // Debounce so a single barrel tap reported via BOTH hover buttonState and
  // ACTION_BUTTON_PRESS / key events never toggles the tool twice.
  private var lastShortcutAt = 0L

  // Optional host callback + built-in floating HUD pill for immediate tool-switch feedback.
  var onHint: ((String) -> Unit)? = null
  private var hintText: String? = null
  private val hideHintRunnable = Runnable {
    hintText = null
    invalidate()
  }
  private val hintBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.argb(225, 20, 34, 56)
    style = Paint.Style.FILL
  }
  private val hintTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.WHITE
    textAlign = Paint.Align.CENTER
  }
  private val hintRectTmp = RectF()

  // Region screenshot / crop state (entered via finger long-press or toolbar button)
  var onCropReady: ((RectF) -> Unit)? = null
  var onCropModeChanged: ((Boolean) -> Unit)? = null
  var cropMode: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      if (!value) {
        cropRect = null
        cropDragging = false
        cropEnteredByLongPress = false
      }
      onCropModeChanged?.invoke(value)
      invalidate()
    }
  private var cropDragging = false
  private var cropEnteredByLongPress = false
  private var cropStartX = 0f
  private var cropStartY = 0f
  private var cropRect: RectF? = null
  private val cropFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.argb(48, 217, 119, 6)
    style = Paint.Style.FILL
  }
  private val cropBorderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.rgb(217, 119, 6)
    style = Paint.Style.STROKE
    strokeWidth = 4f
  }
  private val cropBannerBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.argb(235, 180, 83, 9)
    style = Paint.Style.FILL
  }
  private val cropBannerTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.WHITE
    textAlign = Paint.Align.CENTER
  }

  // ---- Native text selection (划词) state ----
  // 文字层按页懒加载（平台 API 35+ / PdfBox 回退），选中状态用「页内字符扁平下标」表示：
  // anchor = 起点字符，focus = 当前拖到的字符，选区 = [min, max] 闭区间。
  var onSelectModeChanged: ((Boolean) -> Unit)? = null
  var onTextSelectionChanged: ((Boolean) -> Unit)? = null
  var onTextLayerState: ((page: Int, hasText: Boolean) -> Unit)? = null
  var selectMode: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      if (value) {
        cropMode = false
        clearTextSelection()
        ensurePageTextLoaded(currentVisiblePageIndex())
        showHint("划词模式：点按选词，拖动选句")
      } else {
        clearTextSelection()
      }
      onSelectModeChanged?.invoke(value)
      invalidate()
    }
  private val textCache = LruCache<Int, PdfPageText>(8)
  private val textLoadedPages = mutableSetOf<Int>()
  private val textLoadingPages = mutableSetOf<Int>()
  private var selPageIndex = -1
  private var selAnchor = -1
  private var selFocus = -1
  /** 0 = 无手势，1 = 拖选区间，2 = 拖起点手柄，3 = 拖终点手柄。 */
  private var selTouchMode = 0
  private var selDownIndex = -1
  private var selDownX = 0f
  private var selDownY = 0f
  private var selMoved = false
  private val selectTouchSlopPx: Float get() = dpToPx(8f)
  private val selHighlightPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.argb(110, 59, 130, 246)
    style = Paint.Style.FILL
  }
  private val selHandleFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.WHITE
    style = Paint.Style.FILL
  }
  private val selHandleStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.parseColor("#2563EB")
    style = Paint.Style.STROKE
    strokeWidth = 2f * density
  }
  private val selRectTmp = RectF()

  private val gestureDetector = GestureDetector(
    context,
    object : GestureDetector.SimpleOnGestureListener() {
      override fun onDown(e: MotionEvent): Boolean = true

      override fun onLongPress(e: MotionEvent) {
        // 划词模式下长按用于选词，不进入框选截图。
        if (selectMode) return
        // BOTH finger AND stylus long-press enter region screenshot/crop mode
        // (matches desktop EXE long-press clip; pinch-zoom and re-entry are excluded).
        val toolType = e.getToolType(0)
        if (toolType != MotionEvent.TOOL_TYPE_FINGER && toolType != MotionEvent.TOOL_TYPE_STYLUS) return
        if (cropMode || scaleDetector.isInProgress) return
        // Cancel any live stroke; if tap 1 committed only a tiny dot, drop it cleanly.
        cancelLiveStroke()
        if (lastCommittedStrokeWasTap && System.currentTimeMillis() - lastStrokeCommittedAt < 400L && strokes.isNotEmpty()) {
          strokes.removeAt(strokes.lastIndex)
          notifyHistory()
          saveStrokes()
        }
        lastCommittedStrokeWasTap = false
        isPanning = false
        cropEnteredByLongPress = true
        cropMode = true
        cropDragging = true
        cropStartX = e.x
        cropStartY = e.y
        cropRect = RectF(e.x, e.y, e.x, e.y)
        performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS)
        invalidate()
      }

      override fun onDoubleTap(e: MotionEvent): Boolean {
        if (cropMode) return false
        // 划词模式下双击由选区手势自行处理（选词），不触发缩放 / 工具切换。
        if (selectMode) return false
        val toolType = e.getToolType(0)
        // Finger double-tap is always FIT_SCREEN (PDF edge-to-edge / margin toggle,
        // non-PDF 1.0f <-> doubleTapZoomFactor). The user-configured doubleTapAction
        // applies only to stylus / eraser / other non-finger input.
        val action = if (toolType == MotionEvent.TOOL_TYPE_FINGER) {
          DoubleTapAction.FIT_SCREEN
        } else {
          doubleTapAction
        }
        doubleTapConsumed = true
        cancelLiveStroke()
        // If tap 1 of a stylus double-tap just committed a tiny 1-2 pt dot, undo it cleanly.
        if (lastCommittedStrokeWasTap && System.currentTimeMillis() - lastStrokeCommittedAt < 400L && strokes.isNotEmpty()) {
          strokes.removeAt(strokes.lastIndex)
          notifyHistory()
          saveStrokes()
        }
        lastCommittedStrokeWasTap = false
        // Double-tap within 400ms of an eraser tap: the first tap accidentally erased
        // strokes — restore that batch instead of leaving the user's ink destroyed.
        if (lastEraseBatch.isNotEmpty() && System.currentTimeMillis() - lastEraseAt < 400L) {
          strokes.addAll(lastEraseBatch)
          lastEraseBatch.clear()
          notifyHistory()
          saveStrokes()
          invalidate()
        }
        scroller.forceFinished(true)
        when (action) {
          DoubleTapAction.FIT_SCREEN -> {
            if (pdfRenderer != null) {
              val fullWidthScale = (width.toFloat() / pageWidthWorld).coerceIn(0.3f, 5.0f)
              val marginScale = computeFitScale()
              // If not already filling the screen width, snap the PDF cleanly edge-to-edge (offsetX = 0).
              val isFilled = abs(scale - fullWidthScale) < 0.06f && abs(offsetX) < 12f
              if (!isFilled) {
                animateZoomAndOffset(fullWidthScale, 0f, offsetY + (e.y - offsetY) * (1f - fullWidthScale / scale))
              } else {
                val targetX = (width - pageWidthWorld * marginScale) / 2f
                animateZoomAndOffset(marginScale, targetX, offsetY + (e.y - offsetY) * (1f - marginScale / scale))
              }
            } else {
              val targetScale = if (scale > 1.25f) 1.0f else doubleTapZoomFactor
              animateZoomTo(targetScale, e.x, e.y)
            }
            return true
          }
          DoubleTapAction.ZOOM -> {
            val fitScale = computeFitScale()
            val targetScale =
              if (scale > fitScale * 1.25f) fitScale else (fitScale * doubleTapZoomFactor).coerceAtMost(5.0f)
            animateZoomTo(targetScale, e.x, e.y)
            return true
          }
          DoubleTapAction.TOGGLE_ERASER -> {
            togglePenAndEraser()
            return true
          }
          DoubleTapAction.NONE -> {
            doubleTapConsumed = false
            return false
          }
        }
      }

      override fun onFling(
        e1: MotionEvent?,
        e2: MotionEvent,
        velocityX: Float,
        velocityY: Float,
      ): Boolean {
        if (activeDrawPointerId != MotionEvent.INVALID_POINTER_ID && !isPanning) return false
        lastFlingX = 0
        lastFlingY = 0
        scroller.fling(
          0,
          0,
          velocityX.toInt(),
          velocityY.toInt(),
          -100000,
          100000,
          -200000,
          200000,
        )
        flingActive = !scroller.isFinished
        postInvalidateOnAnimation()
        return true
      }
    },
  )

  private val scaleDetector = ScaleGestureDetector(
    context,
    object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
      override fun onScaleBegin(detector: ScaleGestureDetector): Boolean {
        cancelLiveStroke()
        scroller.forceFinished(true)
        zoomAnimator?.cancel()
        isPanning = true
        lastFocalX = detector.focusX
        lastFocalY = detector.focusY
        return true
      }

      override fun onScale(detector: ScaleGestureDetector): Boolean {
        val factor = detector.scaleFactor
        val newScale = (scale * factor).coerceIn(0.25f, 5.0f)
        val applied = newScale / scale
        scale = newScale

        offsetX = detector.focusX - (detector.focusX - offsetX) * applied
        offsetY = detector.focusY - (detector.focusY - offsetY) * applied
        offsetX += detector.focusX - lastFocalX
        offsetY += detector.focusY - lastFocalY
        lastFocalX = detector.focusX
        lastFocalY = detector.focusY

        onScaleChanged(scale)
        updateReportedPage()
        invalidate()
        return true
      }

      override fun onScaleEnd(detector: ScaleGestureDetector) {
        // Pinch settled: after a short debounce re-render the visible slice at the new zoom.
        schedulePdfResolutionRefresh(140L)
      }
    },
  )

  init {
    setBackgroundColor(bgColor)
    if (!pdfPath.isNullOrBlank()) {
      openPdf(pdfPath)
    }
    loadStrokes()
    loadDesktopAnnotationsAsync()
  }

  fun togglePenAndEraser() {
    activeTool = if (activeTool == Tool.ERASER) Tool.PEN else Tool.ERASER
    onToolChanged(activeTool)
    showHint(if (activeTool == Tool.ERASER) "已切换到橡皮擦" else "已切换到钢笔")
  }

  fun triggerStylusShortcut() {
    // Debounce: one physical barrel tap may arrive via hover buttonState, generic
    // ACTION_BUTTON_PRESS AND a vendor KeyEvent — only act once per 350ms.
    val now = System.currentTimeMillis()
    if (now - lastShortcutAt < 350L) return
    lastShortcutAt = now
    when (stylusButtonAction) {
      StylusButtonAction.TOGGLE_ERASER, StylusButtonAction.ERASER -> togglePenAndEraser()
      StylusButtonAction.HIGHLIGHTER -> {
        activeTool = if (activeTool == Tool.HIGHLIGHTER) Tool.PEN else Tool.HIGHLIGHTER
        onToolChanged(activeTool)
        showHint(if (activeTool == Tool.HIGHLIGHTER) "已切换到荧光笔" else "已切换到钢笔")
      }
      StylusButtonAction.PAN -> {
        fingerMode = if (fingerMode == FingerMode.PAN) FingerMode.DRAW else FingerMode.PAN
        showHint(if (fingerMode == FingerMode.DRAW) "单指已切换为手写画笔" else "单指已切换为拖拽画布")
      }
    }
  }

  /** Immediate visual feedback: optional host callback + floating HUD pill (~1.2s). */
  private fun showHint(text: String) {
    onHint?.invoke(text)
    hintText = text
    removeCallbacks(hideHintRunnable)
    postDelayed(hideHintRunnable, 1200L)
    invalidate()
  }

  private fun animateZoomTo(targetScale: Float, focusX: Float, focusY: Float) {
    val applied = targetScale / scale
    val endOffsetX = focusX - (focusX - offsetX) * applied
    val endOffsetY = focusY - (focusY - offsetY) * applied
    animateZoomAndOffset(targetScale, endOffsetX, endOffsetY)
  }

  private fun animateZoomAndOffset(targetScale: Float, endOffsetX: Float, endOffsetY: Float) {
    zoomAnimator?.cancel()
    val startScale = scale
    val startOffsetX = offsetX
    val startOffsetY = offsetY

    zoomAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
      duration = 210L
      interpolator = DecelerateInterpolator()
      addUpdateListener { anim ->
        val t = anim.animatedValue as Float
        scale = startScale + (targetScale - startScale) * t
        offsetX = startOffsetX + (endOffsetX - startOffsetX) * t
        offsetY = startOffsetY + (endOffsetY - startOffsetY) * t
        onScaleChanged(scale)
        updateReportedPage()
        invalidate()
      }
      start()
    }
  }

  override fun computeScroll() {
    super.computeScroll()
    if (scroller.computeScrollOffset()) {
      flingActive = true
      val currX = scroller.currX
      val currY = scroller.currY
      val dx = (currX - lastFlingX).toFloat()
      val dy = (currY - lastFlingY).toFloat()
      lastFlingX = currX
      lastFlingY = currY
      offsetX += dx
      if (pdfRenderer != null && width > 0) clampPdfOffsetX(pageWidthWorld * scale)
      offsetY += dy
      updateReportedPage()
      postInvalidateOnAnimation()
    } else if (flingActive) {
      // Inertial fling just came to rest: refresh the zoomed viewport slice.
      flingActive = false
      schedulePdfResolutionRefresh(140L)
    }
  }

  private fun openPdf(path: String) {
    try {
      val file = File(path)
      if (!file.exists()) return
      val fd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
      val renderer = PdfRenderer(fd)
      synchronized(pdfLock) {
        pdfDescriptor = fd
        pdfRenderer = renderer
        pdfPageCount = renderer.pageCount
      }

      // Sample the first few pages + the initial target page so mixed
      // landscape/portrait PDFs never inherit page 0's aspect for the whole book.
      val sampleIndices = mutableSetOf<Int>()
      for (i in 0 until minOf(5, pdfPageCount)) sampleIndices.add(i)
      if (pdfPageCount > 0) {
        sampleIndices.add((pageNumber - 1).coerceIn(0, pdfPageCount - 1))
      }
      val sampledAspect = mutableMapOf<Int, Float>()
      if (pdfPageCount > 0) {
        synchronized(pdfLock) {
          for (i in sampleIndices) {
            try {
              renderer.openPage(i).use { page ->
                sampledAspect[i] = max(0.2f, page.height.toFloat() / max(1, page.width).toFloat())
              }
            } catch (_: Exception) {
            }
          }
        }
      }
      // Median of sampled aspects resists a couple of landscape cover pages
      // skewing the default height of an otherwise portrait book.
      val sortedAspects = sampledAspect.values.sorted()
      val medianAspect = if (sortedAspects.isEmpty()) defaultAspect else sortedAspects[sortedAspects.size / 2]
      pageTops.clear()
      pageHeights.clear()
      var cursorY = 0f
      for (i in 0 until pdfPageCount) {
        val h = pageWidthWorld * (sampledAspect[i] ?: medianAspect)
        pageTops.add(cursorY)
        pageHeights.add(h)
        cursorY += h + pageGapWorld
      }
      onPdfMetaChanged(pageNumber.coerceIn(1, max(1, pdfPageCount)), pdfPageCount)

      // Sequential metadata-only scan of every page (no render calls) on the
      // background executor. Reconciles true heights with anchor compensation
      // so the page the user is looking at never jumps while we correct layout.
      pdfExecutor.execute {
        val heights = FloatArray(pdfPageCount)
        var ok = pdfPageCount > 0
        synchronized(pdfLock) {
          val active = pdfRenderer
          if (active == null || active.pageCount != pdfPageCount) {
            ok = false
          } else {
            for (i in 0 until pdfPageCount) {
              try {
                active.openPage(i).use { page ->
                  heights[i] = pageWidthWorld * max(0.2f, page.height.toFloat() / max(1, page.width).toFloat())
                }
              } catch (_: Exception) {
                ok = false
                break
              }
            }
          }
        }
        if (ok) {
          post {
            applyMeasuredHeights(heights)
          }
        }
      }
    } catch (_: Exception) {
      closePdf()
    }
  }

  /** Anchor page + its pre-update world top, used to keep the viewport stable. */
  private fun currentAnchor(): Pair<Int, Float> {
    if (initialFitDone) updateReportedPage()
    val idx = (lastReportedPage - 1).coerceIn(0, max(0, pdfPageCount - 1))
    return idx to (pageTops.getOrNull(idx) ?: 0f)
  }

  /**
   * Recomputes cumulative pageTops from pageHeights while pinning [anchorIdx]'s
   * top to the same screen position (no jump). Updates in-place when sized
   * identically so concurrent readers never observe an empty list. MUST run on
   * the UI thread.
   */
  private fun rebuildPageTopsWithAnchor(anchorIdx: Int, oldTop: Float) {
    var cursorY = 0f
    if (pageTops.size == pdfPageCount) {
      for (i in 0 until pdfPageCount) {
        pageTops[i] = cursorY
        cursorY += pageHeights[i] + pageGapWorld
      }
    } else {
      pageTops.clear()
      for (i in 0 until pdfPageCount) {
        pageTops.add(cursorY)
        cursorY += pageHeights[i] + pageGapWorld
      }
    }
    if (initialFitDone && anchorIdx in 0 until pageTops.size) {
      offsetY -= (pageTops[anchorIdx] - oldTop) * scale
    }
  }

  /** Applies measured heights for all pages with anchor compensation (UI thread). */
  private fun applyMeasuredHeights(heights: FloatArray) {
    if (pdfRenderer == null || heights.size != pdfPageCount || pageHeights.size != pdfPageCount) return
    val (anchorIdx, oldTop) = currentAnchor()
    for (i in 0 until pdfPageCount) {
      pageHeights[i] = max(1f, heights[i])
    }
    rebuildPageTopsWithAnchor(anchorIdx, oldTop)
    // Every page's world geometry may have shifted: drop hi-res tiles mapped to old tops.
    clearAllHiResTiles()
    discardHiResRequests()
    updateReportedPage()
    invalidate()
  }

  private fun computeFitScale(): Float {
    if (pdfRenderer == null || width <= 0) return 1.0f
    val targetWidthPx = width * pdfFitMarginRatio
    return (targetWidthPx / pageWidthWorld).coerceIn(0.3f, 2.5f)
  }

  private fun fitPdfToWidth() {
    if (width <= 0 || pdfRenderer == null) return
    scroller.forceFinished(true)
    scale = computeFitScale()
    offsetX = (width - pageWidthWorld * scale) / 2f
    val targetIdx = (pageNumber - 1).coerceIn(0, max(0, pdfPageCount - 1))
    val topY = pageTops.getOrNull(targetIdx) ?: 0f
    offsetY = 20f - topY * scale
    initialFitDone = true
    onScaleChanged(scale)
    // Fit-to-width: drop zoom tiles and (re)ensure the whole-page base bitmaps.
    schedulePdfResolutionRefresh(140L)
  }

  /**
   * Clamp the PDF horizontal offset so the page can never be dragged completely off-screen.
   * - Wider than the viewport: full pan range plus a small edge slack.
   * - Fits the viewport: free sideways parking within ~35% of the page width on each side;
   *   releasing or starting the next gesture never snaps back to center.
   */
  private fun clampPdfOffsetX(scaledPdfW: Float) {
    val w = width.toFloat()
    if (w <= 0f) return
    if (scaledPdfW > w) {
      val slack = pdfPanEdgeSlackPx
      offsetX = offsetX.coerceIn(w - scaledPdfW - slack, slack)
    } else {
      val slack = scaledPdfW * 0.35f
      offsetX = offsetX.coerceIn(-slack, w - scaledPdfW + slack)
    }
  }

  private fun viewportKey(suffix: String): String {
    val safeDoc = docId.replace(Regex("[^a-zA-Z0-9_-]"), "_")
    return "vp_${safeDoc}_$suffix"
  }

  private fun saveViewportState() {
    if (!initialFitDone) return
    prefs.edit()
      .putFloat(viewportKey("scale"), scale)
      .putFloat(viewportKey("ox"), offsetX)
      .putFloat(viewportKey("oy"), offsetY)
      .putInt(viewportKey("page"), pageNumber)
      .apply()
  }

  /**
   * One-shot contract with the parallel "jump from the reading page" task: the caller
   * writes `pending_force_page_doc` (docId) + `pending_force_page_num` (1-based page)
   * into noteforge_ink_prefs before NativeInkActivity opens. Consumed exactly once.
   */
  private fun consumePendingForcePage(): Int? {
    val forceDoc = prefs.getString(KEY_PENDING_FORCE_PAGE_DOC, null) ?: return null
    val forceNum = prefs.getInt(KEY_PENDING_FORCE_PAGE_NUM, 0)
    if (forceDoc != docId || forceNum <= 0) return null
    prefs.edit()
      .remove(KEY_PENDING_FORCE_PAGE_DOC)
      .remove(KEY_PENDING_FORCE_PAGE_NUM)
      .apply()
    return forceNum
  }

  private fun restoreViewportState(): Boolean {
    val forcedPage = consumePendingForcePage()
    if (!prefs.contains(viewportKey("scale"))) {
      // No saved viewport yet: if a forced page was requested, the caller's
      // fitPdfToWidth() will position that (updated) pageNumber.
      if (forcedPage != null) {
        pageNumber = if (pdfPageCount > 0) forcedPage.coerceIn(1, pdfPageCount) else forcedPage
        lastReportedPage = pageNumber
        if (pdfPageCount > 0) onPdfMetaChanged(pageNumber, pdfPageCount)
      }
      return false
    }
    scale = prefs.getFloat(viewportKey("scale"), 1.0f).coerceIn(0.25f, 5.0f)
    offsetX = prefs.getFloat(viewportKey("ox"), 0f)
    offsetY = prefs.getFloat(viewportKey("oy"), 0f)
    if (forcedPage != null) {
      // Keep the user's scale / offsetX, but jump to the requested page instead of
      // the stale vp_*_page saved before leaving for the reading page.
      val target = if (pdfPageCount > 0) forcedPage.coerceIn(1, pdfPageCount) else forcedPage
      pageNumber = target
      lastReportedPage = target
      val forcedTop = pageTops.getOrNull(target - 1)
      if (forcedTop != null) {
        offsetY = 20f - forcedTop * scale
      } else if (pdfRenderer != null) {
        // 版面表尚未建立（例如 PDF 首次打开异常后恢复）：退回按页重新适配，避免沿用旧文档的 offsetY。
        fitPdfToWidth()
        return true
      }
      initialFitDone = true
      onScaleChanged(scale)
      if (pdfPageCount > 0) {
        onPdfMetaChanged(target, pdfPageCount)
      } else {
        loadStrokes()
      }
      schedulePdfResolutionRefresh(140L)
      return true
    }
    val savedPage = prefs.getInt(viewportKey("page"), pageNumber)
    pageNumber = if (pdfPageCount > 0) savedPage.coerceIn(1, pdfPageCount) else max(1, savedPage)
    lastReportedPage = pageNumber
    initialFitDone = true
    onScaleChanged(scale)
    if (pdfPageCount > 0) {
      onPdfMetaChanged(pageNumber, pdfPageCount)
    } else {
      loadStrokes()
    }
    schedulePdfResolutionRefresh(140L)
    return true
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (!initialFitDone && w > 0) {
      if (!restoreViewportState() && pdfRenderer != null) {
        fitPdfToWidth()
      } else if (pdfRenderer == null && !initialFitDone) {
        initialFitDone = true
      }
      schedulePdfResolutionRefresh(140L)
      invalidate()
    } else if (w > 0 && oldw > 0 && w != oldw) {
      // Rotation / split-screen resize: displayed page width changed, re-sharpen visible pages.
      schedulePdfResolutionRefresh(140L)
    }
  }

  /**
   * Layer 1: target width (px) of the whole-page base bitmap, used as the zero-white-flash
   * backdrop for panning/pinching. It only needs fit-to-width 1:1 clarity (zoomed
   * sharpness comes from Layer 2 viewport tiles), so it never scales up with zoom and is
   * capped by the per-page cache budget.
   */
  private fun desiredBitmapWidth(index: Int): Int {
    if (width <= 0) return 1280
    val fitWidth = ceil(width * pdfFitMarginRatio).toInt()
    val aspect = (pageHeights.getOrNull(index) ?: (pageWidthWorld * defaultAspect)) / pageWidthWorld
    val maxByMemory = floor(sqrt(maxPageBitmapBytes / (4.0 * max(0.2, aspect.toDouble())))).toInt()
    return fitWidth.coerceIn(64, maxByMemory.coerceAtLeast(64))
  }

  /** Cheap first paint for tablets/landscape: old 1280px long-side preview before the crisp pass. */
  private fun previewBitmapWidth(index: Int): Int {
    val aspect = (pageHeights.getOrNull(index) ?: (pageWidthWorld * defaultAspect)) / pageWidthWorld
    return (if (aspect <= 1f) 1280 else 1280f / aspect).toInt().coerceAtLeast(64)
  }

  /**
   * Debounced (140ms) refresh of what the visible pages actually need:
   * 1) the whole-page base bitmap at fit-to-width 1:1, and
   * 2) a viewport-local hi-res tile whenever the page is displayed wider than its base
   *    bitmap (zoomed in / high-density screen).
   * Runs on gesture end (pinch / pan / fling), rotation and first layout so gestures
   * never queue a render per frame.
   */
  private fun schedulePdfResolutionRefresh(delayMs: Long = 140L) {
    if (pdfRenderer == null) return
    removeCallbacks(hiResRefreshRunnable)
    postDelayed(hiResRefreshRunnable, delayMs)
  }

  private fun refreshVisiblePdfResolution() {
    if (pdfRenderer == null || pdfPageCount <= 0 || width <= 0) return
    if (pageTops.size < pdfPageCount || pageHeights.size < pdfPageCount) return
    val visibleTop = screenToWorldY(0f) - 400f
    val visibleBottom = screenToWorldY(height.toFloat()) + 400f
    val visiblePages = mutableSetOf<Int>()
    for (i in 0 until pdfPageCount) {
      val top = pageTops[i]
      val bottom = top + pageHeights[i]
      if (bottom < visibleTop) continue
      if (top > visibleBottom) break
      visiblePages.add(i)
      val cached = bitmapCache.get(i)
      val want = desiredBitmapWidth(i)
      val needsBaseUpgrade = cached == null || cached.isRecycled || want > cached.width * 1.06f + 16
      if (needsBaseUpgrade) {
        val pending = synchronized(pendingPages) { pendingPages.contains(i) }
        if (!pending) requestRenderPageAsync(i, want)
        // Wait for the base bitmap before computing its viewport tile.
        continue
      }
      // Base bitmap is present, not recycled and at fit-to-width resolution.
      updateHiResTileForPage(i, cached)
    }
    // Release tiles of pages that scrolled out of view (max 2 active pages kept).
    val stalePages = hiResTiles.keys.filter { it !in visiblePages }
    if (stalePages.isNotEmpty()) {
      for (idx in stalePages) clearHiResTile(idx)
      invalidate()
    }
  }

  /**
   * Layer 2 decision for one visible page: keep the current tile if it still covers
   * the viewport at a sufficient pixel density, drop it when zoomed back to/below the
   * base bitmap, otherwise request a fresh async render.
   */
  private fun updateHiResTileForPage(pageIndex: Int, baseBmp: Bitmap) {
    val displayedWidth = pageWidthWorld * scale
    val needsHiRes = width > 0 && height > 0 && displayedWidth > baseBmp.width * 1.08f
    if (!needsHiRes) {
      clearHiResTile(pageIndex)
      return
    }
    val clip = computeHiResClipWorld(pageIndex) ?: run {
      clearHiResTile(pageIndex)
      return
    }
    val existing = hiResTiles[pageIndex]
    if (existing != null && !existing.bitmap.isRecycled &&
      existing.scaleAtRender >= scale * 0.96f &&
      rectCovers(existing.worldRect, clip)
    ) {
      return
    }
    val pending = hiResPending[pageIndex]
    if (pending != null && pending.token == hiResRequestToken[pageIndex] &&
      pending.scale >= scale * 0.96f &&
      rectCovers(pending.clip, clip)
    ) {
      return
    }
    requestHiResTileAsync(pageIndex, clip, scale)
  }

  /**
   * World-space rect to render for page [pageIndex]: current viewport outset by 15% on
   * every side (so small pen drags / flings never reveal a soft edge), clipped to the
   * page's own bounds [0, pageTops[i], pageWidthWorld, pageTops[i] + pageHeights[i]].
   */
  private fun computeHiResClipWorld(pageIndex: Int): RectF? {
    if (pageIndex < 0 || pageIndex >= pageTops.size || pageIndex >= pageHeights.size) return null
    val pageTop = pageTops[pageIndex]
    val pageBottom = pageTop + pageHeights[pageIndex]
    val viewLeft = screenToWorldX(0f)
    val viewTop = screenToWorldY(0f)
    val viewRight = screenToWorldX(width.toFloat())
    val viewBottom = screenToWorldY(height.toFloat())
    if (viewRight <= viewLeft || viewBottom <= viewTop) return null
    val marginX = (viewRight - viewLeft) * 0.15f
    val marginY = (viewBottom - viewTop) * 0.15f
    val left = max(0f, viewLeft - marginX)
    val top = max(pageTop, viewTop - marginY)
    val right = minOf(pageWidthWorld, viewRight + marginX)
    val bottom = minOf(pageBottom, viewBottom + marginY)
    if (right - left < 1f || bottom - top < 1f) return null
    return RectF(left, top, right, bottom)
  }

  private fun rectCovers(outer: RectF, inner: RectF): Boolean =
    outer.left <= inner.left + 1f &&
      outer.top <= inner.top + 1f &&
      outer.right >= inner.right - 1f &&
      outer.bottom >= inner.bottom - 1f

  /**
   * Renders one viewport-local hi-res tile on the background executor under pdfLock.
   *
   * Coordinate mapping (must stay the exact inverse of onDraw drawing the tile bitmap
   * into [HiResTile.worldRect] under canvas scale = [requestedScale]):
   *   pdf (u, v)
   *     -> world  wx = u * pageWidthWorld / pdfW
   *               wy = pageTop + v * pageHeight / pdfH
   *     -> tile   px = (wx - clip.left) * tileW / clipW
   *               py = (wy - clip.top)  * tileH / clipH
   * so the tile overlays the base bitmap and ink layer pixel-for-pixel with no ghosting.
   */
  private fun requestHiResTileAsync(pageIndex: Int, clip: RectF, requestedScale: Float) {
    if (pdfRenderer == null || pageIndex < 0 || pageIndex >= pageTops.size || pageIndex >= pageHeights.size) return
    if (width <= 0 || height <= 0) return
    val pageTop = pageTops[pageIndex]
    val pageHeight = pageHeights[pageIndex]
    val clipW = max(1f, clip.width())
    val clipH = max(1f, clip.height())
    var tileW = ceil(clipW * requestedScale).toInt().coerceAtLeast(1)
    var tileH = ceil(clipH * requestedScale).toInt().coerceAtLeast(1)
    // Proportional clamp: longest side <= 1.4x the larger viewport side and total pixels
    // <= maxHiResTilePixels (~6M px / ~24 MB). Still ~1:1 at 3x-5x zoom on common tablets.
    val maxSide = ceil(max(width, height) * 1.4f).toInt().coerceAtLeast(1)
    val longest = max(tileW, tileH)
    var factor = 1f
    if (longest > maxSide) factor = minOf(factor, maxSide / longest.toFloat())
    val pixels = tileW.toDouble() * tileH.toDouble()
    if (pixels > maxHiResTilePixels) {
      factor = minOf(factor, sqrt(maxHiResTilePixels / pixels).toFloat())
    }
    if (factor < 1f) {
      tileW = max(1, (tileW * factor).toInt())
      tileH = max(1, (tileH * factor).toInt())
    }
    val tileClip = RectF(clip)
    nextHiResToken += 1
    val token = nextHiResToken
    hiResRequestToken[pageIndex] = token
    hiResPending[pageIndex] = HiResRequest(token, RectF(tileClip), requestedScale)
    pdfExecutor.execute {
      var rendered: Bitmap? = null
      try {
        synchronized(pdfLock) {
          val renderer = pdfRenderer
          if (renderer != null && pageIndex < renderer.pageCount) {
            renderer.openPage(pageIndex).use { page ->
              val pdfW = max(1, page.width).toFloat()
              val pdfH = max(1, page.height).toFloat()
              val tileScaleX = tileW / clipW
              val tileScaleY = tileH / clipH
              val matrix = Matrix()
              matrix.setScale(
                (pageWidthWorld / pdfW) * tileScaleX,
                (pageHeight / pdfH) * tileScaleY,
              )
              // Translate so clip.left / clip.top land on tile pixel (0, 0).
              matrix.postTranslate(
                -tileClip.left * tileScaleX,
                (pageTop - tileClip.top) * tileScaleY,
              )
              val bmp = Bitmap.createBitmap(tileW, tileH, Bitmap.Config.ARGB_8888)
              bmp.eraseColor(Color.WHITE)
              // RENDER_MODE_FOR_PRINT honors the Matrix at full target resolution with proper
              // glyph anti-aliasing (RENDER_MODE_FOR_DISPLAY targets unscaled 1:1 previews and
              // softens thin formula strokes once zoomed); same mode as the base layer so the
              // tile seamlessly matches the base page's ink density.
              page.render(bmp, null, matrix, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
              rendered = bmp
            }
          }
        }
      } catch (_: OutOfMemoryError) {
        // Tile allocation is hard-capped, but degrade gracefully (base bitmap still shows).
        rendered?.recycle()
        rendered = null
      } catch (_: Exception) {
        rendered?.recycle()
        rendered = null
      }
      val bmp = rendered
      post {
        // UI thread from here: safe to install / recycle tiles.
        if (hiResPending[pageIndex]?.token == token) hiResPending.remove(pageIndex)
        if (bmp == null || bmp.isRecycled) return@post
        val superseded = hiResRequestToken[pageIndex] != token
        val layoutChanged = pdfRenderer == null ||
          pageIndex >= pageTops.size || pageIndex >= pageHeights.size ||
          abs(pageTops[pageIndex] - pageTop) > 0.5f ||
          abs(pageHeights[pageIndex] - pageHeight) > 0.5f
        if (superseded || layoutChanged) {
          bmp.recycle()
          return@post
        }
        // Swap in the new tile first, then recycle the old one — onDraw (main thread)
        // only ever sees whole bitmaps, never a recycled one.
        val old = hiResTiles.put(pageIndex, HiResTile(pageIndex, tileClip, requestedScale, bmp))
        hiResTileStamps[pageIndex] = ++hiResTileClock
        if (old != null && !old.bitmap.isRecycled) old.bitmap.recycle()
        trimHiResTiles(keepPage = pageIndex)
        invalidate()
        // Viewport may have moved while this render was queued: let the debounced refresh
        // decide whether this tile still covers the screen.
        schedulePdfResolutionRefresh(60L)
      }
    }
  }

  /** UI thread only: keep at most MAX_HI_RES_TILE_PAGES tiles, dropping the oldest others. */
  private fun trimHiResTiles(keepPage: Int) {
    while (hiResTiles.size > MAX_HI_RES_TILE_PAGES) {
      val victim = hiResTiles.keys
        .filter { it != keepPage }
        .minByOrNull { hiResTileStamps[it] ?: 0L } ?: break
      clearHiResTile(victim)
    }
  }

  /** UI thread only: removes one page's tile and recycles its bitmap (no draw references it). */
  private fun clearHiResTile(pageIndex: Int) {
    val tile = hiResTiles.remove(pageIndex) ?: return
    hiResTileStamps.remove(pageIndex)
    if (!tile.bitmap.isRecycled) tile.bitmap.recycle()
  }

  /** UI thread only: drops every tile (page switch / layout fix / closePdf). */
  private fun clearAllHiResTiles() {
    for (tile in hiResTiles.values) {
      if (!tile.bitmap.isRecycled) tile.bitmap.recycle()
    }
    hiResTiles.clear()
    hiResTileStamps.clear()
  }

  /** Invalidate in-flight tile renders; their results will be recycled when posted back. */
  private fun discardHiResRequests() {
    hiResPending.clear()
    hiResRequestToken.clear()
  }

  private fun requestRenderPageAsync(index: Int, targetWidth: Int) {
    if (index < 0 || index >= pdfPageCount || pdfRenderer == null) return
    synchronized(pendingPages) {
      if (pendingPages.contains(index)) return
      pendingPages.add(index)
    }
    nextRenderToken += 1
    val token = nextRenderToken
    renderTokens[index] = token
    pdfExecutor.execute {
      var rendered: Bitmap? = null
      var actualH = 0f
      try {
        synchronized(pdfLock) {
          val renderer = pdfRenderer
          if (renderer != null && index < renderer.pageCount) {
            renderer.openPage(index).use { page ->
              val aspect = max(0.2f, page.height.toFloat() / max(1, page.width).toFloat())
              actualH = pageWidthWorld * aspect
              // 1 bitmap px == 1 screen px at the requested zoom; still hard-cap the
              // bitmap by the per-page memory budget so the LRU can never self-evict.
              val maxWByMemory = floor(sqrt(maxPageBitmapBytes / (4.0 * aspect))).toInt().coerceAtLeast(64)
              val bw = targetWidth.coerceIn(64, maxWByMemory)
              val bh = max(1, (bw * aspect).toInt())
              val bmp = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888)
              bmp.eraseColor(Color.WHITE)
              page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
              rendered = bmp
            }
          }
        }
      } catch (_: Exception) {
        rendered?.recycle()
        rendered = null
      } catch (_: OutOfMemoryError) {
        // 底图也按内存预算封顶；极端情况下 OOM 也要降级为空占位而不是让 Activity 崩溃。
        rendered?.recycle()
        rendered = null
      }
      val bmp = rendered
      post {
        synchronized(pendingPages) {
          pendingPages.remove(index)
        }
        if (bmp == null || bmp.isRecycled) return@post
        // Never cache a bitmap into a closed PDF renderer, or one superseded by a newer request.
        if (pdfRenderer == null || index >= pdfPageCount || pageHeights.size != pdfPageCount ||
          renderTokens[index] != token
        ) {
          bmp.recycle()
          return@post
        }
        // onDraw() stretches bmp onto pageRectTmp, so synchronize the page's
        // true height with the layout before caching (with anchor compensation).
        if (abs(pageHeights[index] - actualH) > 0.5f) {
          val (anchorIdx, oldTop) = currentAnchor()
          pageHeights[index] = actualH
          rebuildPageTopsWithAnchor(anchorIdx, oldTop)
          // Page geometry moved: viewport tiles mapped to the old geometry are stale.
          clearAllHiResTiles()
          discardHiResRequests()
          updateReportedPage()
        }
        bitmapCache.put(index, bmp)
        invalidate()
      }
    }
  }

  fun closePdf() {
    zoomAnimator?.cancel()
    scroller.forceFinished(true)
    flingActive = false
    removeCallbacks(hiResRefreshRunnable)
    renderTokens.clear()
    clearAllHiResTiles()
    discardHiResRequests()
    clearTextSelection()
    textCache.evictAll()
    textLoadedPages.clear()
    textLoadingPages.clear()
    pdfExecutor.shutdownNow()
    synchronized(pdfLock) {
      bitmapCache.evictAll()
      try {
        pdfRenderer?.close()
      } catch (_: Exception) {
      }
      try {
        pdfDescriptor?.close()
      } catch (_: Exception) {
      }
      pdfRenderer = null
      pdfDescriptor = null
    }
  }

  fun setTool(tool: Tool) {
    if (selectMode) selectMode = false
    activeTool = tool
    showHint(
      when (tool) {
        Tool.PEN -> "已切换到钢笔"
        Tool.HIGHLIGHTER -> "已切换到荧光笔"
        Tool.ERASER -> "已切换到橡皮擦"
      },
    )
  }

  fun setColor(color: Int) {
    if (selectMode) selectMode = false
    activeColor = color
  }

  fun setStrokeWidth(width: Float) {
    if (selectMode) selectMode = false
    activeWidth = width
  }

  fun resetView() {
    if (pdfRenderer != null) {
      fitPdfToWidth()
      invalidate()
      return
    }
    scroller.forceFinished(true)
    animateZoomTo(1.0f, width / 2f, height / 2f)
  }

  fun undo() {
    if (strokes.isEmpty()) return
    redoStack.add(strokes.removeAt(strokes.lastIndex))
    notifyHistory()
    saveStrokes()
    invalidate()
  }

  fun redo() {
    if (redoStack.isEmpty()) return
    strokes.add(redoStack.removeAt(redoStack.lastIndex))
    notifyHistory()
    saveStrokes()
    invalidate()
  }

  fun clearPage() {
    if (strokes.isEmpty()) return
    strokes.clear()
    redoStack.clear()
    notifyHistory()
    saveStrokes()
    invalidate()
  }

  fun switchPage(newPage: Int) {
    if (pdfRenderer != null && pdfPageCount > 0) {
      scroller.forceFinished(true)
      val target = newPage.coerceIn(1, pdfPageCount)
      clearTextSelection()
      pageNumber = target
      if (selectMode) ensurePageTextLoaded(target - 1)
      val topY = pageTops.getOrNull(target - 1)
      if (topY == null) {
        // 版面表缺失时退回按页适配，绝不让越界下标崩在切页手势上。
        fitPdfToWidth()
        invalidate()
        return
      }
      offsetY = 20f - topY * scale
      updateReportedPage()
      schedulePdfResolutionRefresh(140L)
      invalidate()
      return
    }
    saveStrokes()
    pageNumber = max(1, newPage)
    loadStrokes()
    invalidate()
  }

  fun persistNow() {
    saveViewportState()
    saveStrokes()
  }

  /**
   * Renders the current page (PDF page or visible handwriting-book area) composited
   * with its ink strokes into a PNG, independent of current zoom/pan. Used by the
   * "交给 Harness" bridge so the PC harness receives the exact page screenshot.
   */
  fun snapshotPagePng(outFile: File): Boolean {
    return try {
      persistNow()
      val bmp: Bitmap
      if (!pdfPath.isNullOrBlank() && pdfPageCount > 0) {
        val pageIdx = (pageNumber - 1).coerceIn(0, pdfPageCount - 1)
        val worldTop = pageTops.getOrNull(pageIdx) ?: 0f
        var worldH = pageHeights.getOrNull(pageIdx) ?: (pageWidthWorld * defaultAspect)
        val worldW = pageWidthWorld
        val outW = 1600
        var outH = (outW.toFloat() * worldH / worldW).toInt().coerceIn(1, 4096)
        var pageBmp: Bitmap? = null
        val fd = ParcelFileDescriptor.open(File(pdfPath), ParcelFileDescriptor.MODE_READ_ONLY)
        try {
          PdfRenderer(fd).use { renderer ->
            renderer.openPage(pageIdx).use { page ->
              // Always derive output height from this page's true PDF dimensions
              // so mixed-orientation pages never distort even before layout scan completes.
              val actualAspect = max(0.2f, page.height.toFloat() / max(1, page.width).toFloat())
              worldH = pageWidthWorld * actualAspect
              outH = (outW.toFloat() * actualAspect).toInt().coerceIn(1, 4096)
              val p = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
              p.eraseColor(Color.WHITE)
              page.render(p, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
              pageBmp = p
            }
          }
        } finally {
          fd.close()
        }
        bmp = pageBmp ?: return false
        val c = Canvas(bmp)
        c.save()
        c.scale(outW.toFloat() / worldW, outH.toFloat() / worldH)
        c.translate(0f, -worldTop)
        drawDesktopAnnotationsForPage(c, pageIdx + 1, worldTop, worldH)
        for (stroke in strokes) {
          drawStroke(c, stroke)
        }
        c.restore()
      } else {
        val leftW = screenToWorldX(0f)
        val topW = screenToWorldY(0f)
        val rightW = screenToWorldX(width.toFloat())
        val bottomW = screenToWorldY(height.toFloat())
        val worldW = max(1f, rightW - leftW)
        val worldH = max(1f, bottomW - topW)
        val outW = 1400
        val outH = (outW.toFloat() * worldH / worldW).toInt().coerceIn(400, 4096)
        bmp = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
        bmp.eraseColor(bgColor)
        val c = Canvas(bmp)
        c.scale(outW.toFloat() / worldW, outH.toFloat() / worldH)
        c.translate(-leftW, -topW)
        for (stroke in strokes) {
          drawStroke(c, stroke)
        }
      }
      outFile.parentFile?.mkdirs()
      FileOutputStream(outFile).use { out ->
        bmp.compress(Bitmap.CompressFormat.PNG, 92, out)
        out.flush()
      }
      bmp.recycle()
      true
    } catch (_: Exception) {
      false
    }
  }

  /**
   * MUST be called on the UI/main thread: synchronously renders the view (PDF +
   * ink, overlays hidden) via View.draw() and crops to the selected screen rect.
   * The returned Bitmap can then be handed to a background thread for PNG encoding
   * via [saveBitmapPng]. Returns null if the selection is invalid.
   */
  fun captureRegionBitmapOnUi(screenRect: RectF): Bitmap? {
    return try {
      persistNow()
      if (width <= 0 || height <= 0) return null
      val left = screenRect.left.coerceIn(0f, width.toFloat()).toInt()
      val top = screenRect.top.coerceIn(0f, height.toFloat()).toInt()
      val right = screenRect.right.coerceIn(0f, width.toFloat()).toInt()
      val bottom = screenRect.bottom.coerceIn(0f, height.toFloat()).toInt()
      val selW = right - left
      val selH = bottom - top
      if (selW < 24 || selH < 24) return null

      // Hide crop overlay + hover cursor while capturing view contents (UI thread only!).
      val prevRect = cropRect
      val prevHover = hoverVisible
      val prevHint = hintText
      cropRect = null
      hoverVisible = false
      hintText = null
      val fullBmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
      try {
        draw(Canvas(fullBmp))
      } finally {
        cropRect = prevRect
        hoverVisible = prevHover
        hintText = prevHint
      }
      val cropped = Bitmap.createBitmap(fullBmp, left, top, selW, selH)
      if (cropped !== fullBmp) fullBmp.recycle()
      cropped
    } catch (_: Exception) {
      null
    }
  }

  /** Background-thread-safe: encodes the captured bitmap as PNG, then recycles it. */
  fun saveBitmapPng(bmp: Bitmap, outFile: File): Boolean {
    return try {
      outFile.parentFile?.mkdirs()
      FileOutputStream(outFile).use { out ->
        bmp.compress(Bitmap.CompressFormat.PNG, 94, out)
        out.flush()
      }
      if (!bmp.isRecycled) bmp.recycle()
      true
    } catch (_: Exception) {
      if (!bmp.isRecycled) bmp.recycle()
      false
    }
  }

  /**
   * Safe wrapper kept for compatibility: MUST be invoked on the UI thread —
   * the view capture happens synchronously here, only the PNG encode runs on
   * a background thread (View.draw is NEVER called off the main thread).
   */
  fun snapshotRegionPng(screenRect: RectF, outFile: File): Boolean {
    val bmp = captureRegionBitmapOnUi(screenRect) ?: return false
    Thread { saveBitmapPng(bmp, outFile) }.start()
    return true
  }

  private fun notifyHistory() {
    onHistoryChanged(strokes.isNotEmpty(), redoStack.isNotEmpty())
  }

  private fun screenToWorldX(sx: Float): Float = (sx - offsetX) / scale
  private fun screenToWorldY(sy: Float): Float = (sy - offsetY) / scale

  private fun updateReportedPage() {
    if (pdfRenderer == null || pdfPageCount <= 0 || pageTops.isEmpty()) return
    val centerWorldY = screenToWorldY(height * 0.35f)
    var found = 0
    for (i in 0 until pageTops.size) {
      if (centerWorldY >= pageTops[i]) {
        found = i
      } else {
        break
      }
    }
    val oneBased = found + 1
    if (oneBased != lastReportedPage) {
      lastReportedPage = oneBased
      pageNumber = oneBased
      if (selectMode) {
        if (selPageIndex >= 0 && selPageIndex != oneBased - 1) clearTextSelection()
        ensurePageTextLoaded(oneBased - 1)
      }
      onPdfMetaChanged(oneBased, pdfPageCount)
    }
  }

  private fun cancelLiveStroke() {
    liveStroke = null
    activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    canvas.drawColor(bgColor)

    drawPaperBackground(canvas)

    canvas.save()
    canvas.translate(offsetX, offsetY)
    canvas.scale(scale, scale)

    if (pdfRenderer != null && pdfPageCount > 0) {
      val visibleTop = screenToWorldY(0f) - 400f
      val visibleBottom = screenToWorldY(height.toFloat()) + 400f
      for (i in 0 until pdfPageCount) {
        val top = pageTops.getOrNull(i) ?: break
        val height = pageHeights.getOrNull(i) ?: break
        val bottom = top + height
        if (bottom < visibleTop) continue
        if (top > visibleBottom) break
        pageRectTmp.set(0f, top, pageWidthWorld, bottom)
        canvas.drawRoundRect(
          pageRectTmp.left + 4f,
          pageRectTmp.top + 6f,
          pageRectTmp.right + 4f,
          pageRectTmp.bottom + 6f,
          10f,
          10f,
          pdfShadowPaint,
        )
        canvas.drawRect(pageRectTmp, pdfBgPaint)
        val bmp = bitmapCache.get(i)
        if (bmp != null && !bmp.isRecycled) {
          val bmpAspect = bmp.height.toFloat() / max(1, bmp.width).toFloat()
          val rectAspect = pageRectTmp.height() / max(1f, pageRectTmp.width())
          var baseCoversFullPage = true
          if (abs(bmpAspect - rectAspect) > 0.05f) {
            // Safeguard: never stretch a page bitmap if layout height lags behind.
            baseCoversFullPage = false
            val fit = minOf(
              pageRectTmp.width() / max(1, bmp.width).toFloat(),
              pageRectTmp.height() / max(1, bmp.height).toFloat(),
            )
            val drawW = bmp.width * fit
            val drawH = bmp.height * fit
            val left = pageRectTmp.left + (pageRectTmp.width() - drawW) / 2f
            val topFit = pageRectTmp.top + (pageRectTmp.height() - drawH) / 2f
            hintRectTmp.set(left, topFit, left + drawW, topFit + drawH)
            canvas.drawBitmap(bmp, null, hintRectTmp, pdfBitmapPaint)
          } else {
            canvas.drawBitmap(bmp, null, pageRectTmp, pdfBitmapPaint)
          }
          // Layer 2: viewport-local hi-res tile overlaid on the base bitmap. Its worldRect
          // is in world coordinates, so it stays glued to the page during pinch/pan, and
          // desktop annotations + ink are drawn afterwards (always on top of the PDF).
          if (baseCoversFullPage) {
            val tile = hiResTiles[i]
            if (tile != null && !tile.bitmap.isRecycled) {
              canvas.drawBitmap(tile.bitmap, null, tile.worldRect, pdfBitmapPaint)
            }
          }
          // Displayed wider than the base bitmap (zoomed in / high-density screen):
          // after the gesture settles the debounced pass renders a fresh viewport tile.
          if (pageWidthWorld * scale > bmp.width * 1.08f) {
            schedulePdfResolutionRefresh(140L)
          }
        } else {
          val want = desiredBitmapWidth(i)
          val previewW = previewBitmapWidth(i)
          if (want > previewW * 1.25f) {
            // Big screens: show the old fast preview first, then replace it with the crisp bitmap.
            requestRenderPageAsync(i, previewW)
            schedulePdfResolutionRefresh(320L)
          } else {
            requestRenderPageAsync(i, want)
          }
        }
        drawDesktopAnnotationsForPage(canvas, i + 1, top, height)
      }
    } else {
      drawDesktopAnnotationsForPage(canvas, pageNumber, 0f, pageWidthWorld * defaultAspect)
    }

    for (stroke in strokes) {
      drawStroke(canvas, stroke)
    }
    liveStroke?.let { drawStroke(canvas, it) }
    if (selectMode) drawTextSelection(canvas)

    canvas.restore()

    if (selectMode) drawSelectionHandles(canvas)

    // Stylus hover nib cursor preview
    if (hoverCursorEnabled && hoverVisible) {
      hoverPaint.color = if (activeTool == Tool.ERASER) Color.parseColor("#A8422D") else activeColor
      val r = when (activeTool) {
        Tool.ERASER -> 18f
        Tool.HIGHLIGHTER -> (activeWidth * 1.6f * scale).coerceIn(6f, 36f)
        Tool.PEN -> (activeWidth * 0.7f * scale).coerceIn(4f, 20f)
      }
      canvas.drawCircle(hoverX, hoverY, r, hoverPaint)
    }

    // Long-press region screenshot selection rectangle
    cropRect?.let { r ->
      canvas.drawRect(r, cropFillPaint)
      canvas.drawRect(r, cropBorderPaint)
    }

    // Unmistakable banner while in screenshot mode with no (or a tiny) selection yet.
    if (cropMode && (cropRect == null || cropRect!!.width() < 10f)) {
      val msg = "截图框选模式：拖动框选区域（点右上角「取消框选」退出）"
      val density = resources.displayMetrics.density
      cropBannerTextPaint.textSize = 13f * density
      val textW = cropBannerTextPaint.measureText(msg)
      val padH = 16f * density
      val padV = 10f * density
      val pillW = textW + padH * 2f
      val pillH = cropBannerTextPaint.textSize + padV * 2f
      val pillLeft = (width - pillW) / 2f
      val pillTop = 18f * density
      hintRectTmp.set(pillLeft, pillTop, pillLeft + pillW, pillTop + pillH)
      canvas.drawRoundRect(hintRectTmp, pillH / 2f, pillH / 2f, cropBannerBgPaint)
      val fm = cropBannerTextPaint.fontMetrics
      val baseline = pillTop + pillH / 2f - (fm.ascent + fm.descent) / 2f
      canvas.drawText(msg, width / 2f, baseline, cropBannerTextPaint)
    }

    // Floating tool-switch hint pill (~1.2s, see showHint()).
    hintText?.let { msg ->
      val density = resources.displayMetrics.density
      hintTextPaint.textSize = 14f * density
      val textW = hintTextPaint.measureText(msg)
      val padH = 18f * density
      val padV = 10f * density
      val pillW = textW + padH * 2f
      val pillH = hintTextPaint.textSize + padV * 2f
      val pillLeft = (width - pillW) / 2f
      val pillTop = height - pillH - 48f * density
      hintRectTmp.set(pillLeft, pillTop, pillLeft + pillW, pillTop + pillH)
      canvas.drawRoundRect(hintRectTmp, pillH / 2f, pillH / 2f, hintBgPaint)
      val fm = hintTextPaint.fontMetrics
      val baseline = pillTop + pillH / 2f - (fm.ascent + fm.descent) / 2f
      canvas.drawText(msg, width / 2f, baseline, hintTextPaint)
    }
  }

  private fun drawPaperBackground(canvas: Canvas) {
    if (paperStyle == PaperStyle.BLANK) return
    val stepPx = gridSpacing.worldStep * scale
    if (stepPx < 14f) return

    val startX = ((offsetX % stepPx) + stepPx) % stepPx
    val startY = ((offsetY % stepPx) + stepPx) % stepPx

    when (paperStyle) {
      PaperStyle.GRID -> {
        gridPaint.strokeWidth = if (scale > 1.5f) 1.5f else 1.1f
        var x = startX
        while (x < width) {
          canvas.drawLine(x, 0f, x, height.toFloat(), gridPaint)
          x += stepPx
        }
        var y = startY
        while (y < height) {
          canvas.drawLine(0f, y, width.toFloat(), y, gridPaint)
          y += stepPx
        }
      }
      PaperStyle.RULED -> {
        gridPaint.strokeWidth = if (scale > 1.5f) 1.5f else 1.2f
        var y = startY
        while (y < height) {
          canvas.drawLine(0f, y, width.toFloat(), y, gridPaint)
          y += stepPx
        }
      }
      PaperStyle.DOTS -> {
        val r = (1.6f * scale).coerceIn(1.2f, 3.0f)
        var x = startX
        while (x < width) {
          var y = startY
          while (y < height) {
            canvas.drawCircle(x, y, r, dotPaint)
            y += stepPx
          }
          x += stepPx
        }
      }
      PaperStyle.BLANK -> Unit
    }
  }

  private fun drawStroke(canvas: Canvas, stroke: InkStroke) {
    val pts = stroke.points
    if (pts.isEmpty()) return

    strokePaint.color = stroke.color
    strokePaint.alpha = if (stroke.tool == Tool.HIGHLIGHTER) 88 else 255
    val widthFactor = if (stroke.tool == Tool.HIGHLIGHTER) 3.2f else 1.0f

    if (pts.size == 1) {
      val pt = pts[0]
      val r = (stroke.baseWidth * widthFactor * pressureFactor(pt.p)) / 2f
      strokePaint.style = Paint.Style.FILL
      canvas.drawCircle(pt.x, pt.y, max(0.8f, r), strokePaint)
      strokePaint.style = Paint.Style.STROKE
      return
    }

    if (stroke.tool == Tool.HIGHLIGHTER) {
      pathTmp.reset()
      pathTmp.moveTo(pts[0].x, pts[0].y)
      for (i in 1 until pts.size) {
        val prev = pts[i - 1]
        val cur = pts[i]
        pathTmp.quadTo(prev.x, prev.y, (prev.x + cur.x) * 0.5f, (prev.y + cur.y) * 0.5f)
      }
      val last = pts.last()
      pathTmp.lineTo(last.x, last.y)
      strokePaint.strokeWidth = stroke.baseWidth * widthFactor
      canvas.drawPath(pathTmp, strokePaint)
      return
    }

    for (i in 1 until pts.size) {
      val prev = pts[i - 1]
      val cur = pts[i]
      val p = (prev.p + cur.p) * 0.5f
      strokePaint.strokeWidth = max(0.8f, stroke.baseWidth * pressureFactor(p))
      canvas.drawLine(prev.x, prev.y, cur.x, cur.y, strokePaint)
    }
  }

  private fun pressureFactor(pressure: Float): Float {
    if (pressureMode == PressureMode.OFF) return 1.0f
    val clamped = pressure.coerceIn(0.05f, 1.0f)
    return when (pressureMode) {
      PressureMode.OFF -> 1.0f
      PressureMode.SOFT -> 0.55f + clamped * 0.95f
      PressureMode.NORMAL -> 0.25f + clamped.pow(0.85f) * 2.0f
      PressureMode.SHARP -> 0.14f + clamped.pow(0.75f) * 2.85f
    }
  }

  override fun onHoverEvent(event: MotionEvent): Boolean {
    // Capacitive barrel double-tap pens often surface ONLY as buttonState changes in
    // hover events: trigger the shortcut on the rising edge (0 -> pressed).
    val nowDown =
      (event.buttonState and (MotionEvent.BUTTON_STYLUS_PRIMARY or MotionEvent.BUTTON_STYLUS_SECONDARY)) != 0
    if (!lastHoverStylusBtnDown && nowDown) {
      triggerStylusShortcut()
    }
    lastHoverStylusBtnDown = nowDown

    if (!hoverCursorEnabled) return super.onHoverEvent(event)
    when (event.actionMasked) {
      MotionEvent.ACTION_HOVER_ENTER, MotionEvent.ACTION_HOVER_MOVE -> {
        hoverVisible = true
        hoverX = event.x
        hoverY = event.y
        invalidate()
        return true
      }
      MotionEvent.ACTION_HOVER_EXIT -> {
        lastHoverStylusBtnDown = false
        hoverVisible = false
        invalidate()
        return true
      }
    }
    return super.onHoverEvent(event)
  }

  override fun onGenericMotionEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_BUTTON_PRESS) {
      val btn = event.actionButton
      if ((btn and (MotionEvent.BUTTON_STYLUS_PRIMARY or MotionEvent.BUTTON_STYLUS_SECONDARY)) != 0) {
        triggerStylusShortcut()
        return true
      }
    }
    return super.onGenericMotionEvent(event)
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    hoverVisible = false
    val actionMasked = event.actionMasked
    val actionIndex = event.actionIndex
    val pointerId = event.getPointerId(actionIndex)
    val toolType = event.getToolType(actionIndex)

    if (toolType == MotionEvent.TOOL_TYPE_STYLUS && !stylusDetected) {
      stylusDetected = true
      onPalmModeChanged(true)
    }

    // Region screenshot drag handling
    if (cropMode) {
      when (actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          cropDragging = true
          cropStartX = event.x
          cropStartY = event.y
          cropRect = RectF(event.x, event.y, event.x, event.y)
          invalidate()
          return true
        }
        MotionEvent.ACTION_MOVE -> {
          if (cropDragging) {
            cropRect = RectF(
              minOf(cropStartX, event.x),
              minOf(cropStartY, event.y),
              maxOf(cropStartX, event.x),
              maxOf(cropStartY, event.y),
            )
            invalidate()
          }
          return true
        }
        MotionEvent.ACTION_UP -> {
          val finalRect = cropRect?.let { RectF(it) }
          val validBox = finalRect != null && finalRect.width() >= 36f && finalRect.height() >= 36f
          if (validBox) {
            cropDragging = false
            cropEnteredByLongPress = false
            cropMode = false
            onCropReady?.invoke(finalRect!!)
          } else if (cropEnteredByLongPress) {
            // User long-pressed (felt the vibration) and lifted expecting to START
            // dragging a box, exactly like the desktop EXE. STAY in crop mode and
            // show the banner; only Cancel in the top bar (or a valid box) exits.
            cropEnteredByLongPress = false
            cropDragging = false
            cropRect = null
            invalidate()
          } else {
            // Plain short tap in crop mode with no usable box: keep waiting for a drag.
            cropDragging = false
            cropRect = null
            invalidate()
          }
          return true
        }
        MotionEvent.ACTION_CANCEL -> {
          if (cropEnteredByLongPress) {
            cropEnteredByLongPress = false
            cropDragging = false
            cropRect = null
            invalidate()
          } else {
            cropDragging = false
            cropMode = false
          }
          return true
        }
      }
      return true
    }

    // 原生划词：单指手势全部由选区逻辑消费（点按选词 / 拖动选句 / 拖手柄）；双指仍走下面的缩放平移。
    if (selectMode) {
      if (event.pointerCount <= 1 && !scaleDetector.isInProgress) {
        if (handleSelectTouch(event)) return true
      } else {
        selTouchMode = 0
      }
    }

    scaleDetector.onTouchEvent(event)
    gestureDetector.onTouchEvent(event)

    // If onDoubleTap fired during this touch sequence, consume the rest of the gesture
    // so tap 2 never draws a stray stroke or starts panning with the pre-toggle tool.
    if (doubleTapConsumed) {
      if (actionMasked == MotionEvent.ACTION_UP || actionMasked == MotionEvent.ACTION_CANCEL) {
        doubleTapConsumed = false
      }
      return true
    }

    val stylusBtnHeld =
      (event.buttonState and (MotionEvent.BUTTON_STYLUS_PRIMARY or MotionEvent.BUTTON_STYLUS_SECONDARY)) != 0
    val forceButtonPan = stylusBtnHeld && stylusButtonAction == StylusButtonAction.PAN
    val effectiveTool = when {
      toolType == MotionEvent.TOOL_TYPE_ERASER -> Tool.ERASER
      stylusBtnHeld && (stylusButtonAction == StylusButtonAction.ERASER || stylusButtonAction == StylusButtonAction.TOGGLE_ERASER) -> Tool.ERASER
      stylusBtnHeld && stylusButtonAction == StylusButtonAction.HIGHLIGHTER -> Tool.HIGHLIGHTER
      else -> activeTool
    }

    if (event.pointerCount >= 2 || scaleDetector.isInProgress) {
      cancelLiveStroke()
      isPanning = true
      panAxisLockedY = false
      panHorizontalUnlocked = false
      return true
    }

    // KEY FIX: When fingerMode == PAN (default!), single finger ALWAYS pans immediately —
    // you NEVER have to tap with the stylus first!
    val isFingerPan =
      forceButtonPan || (toolType == MotionEvent.TOOL_TYPE_FINGER && (selectMode || fingerMode == FingerMode.PAN || stylusDetected))

    when (actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        scroller.forceFinished(true)
        if (isFingerPan) {
          isPanning = true
          lastPanX = event.getX(0)
          lastPanY = event.getY(0)
          panStartX = lastPanX
          panStartY = lastPanY
          panAxisLockedY = false
          panHorizontalUnlocked = false
          // NOTE: offsetX is intentionally left untouched — the page stays wherever
          // the user parked it during the previous gesture.
          return true
        }
        isPanning = false
        activeDrawPointerId = pointerId
        val wx = screenToWorldX(event.getX(0))
        val wy = screenToWorldY(event.getY(0))
        val wp = event.getPressure(0)

        if (effectiveTool == Tool.ERASER) {
          eraseNear(wx, wy)
          return true
        }

        redoStack.clear()
        liveStroke = InkStroke(
          tool = effectiveTool,
          color = activeColor,
          baseWidth = activeWidth,
          points = mutableListOf(InkPoint(wx, wy, wp)),
        )
        invalidate()
        return true
      }

      MotionEvent.ACTION_MOVE -> {
        if (isPanning || isFingerPan) {
          val x = event.getX(0)
          val y = event.getY(0)
          val dx = x - lastPanX
          val dy = y - lastPanY
          val pdfActive = pdfRenderer != null && width > 0
          if (pdfActive) {
            val scaledPdfW = pageWidthWorld * scale
            val totalDx = abs(x - panStartX)
            val totalDy = abs(y - panStartY)
            // Two-stage horizontal state machine:
            // 1) vertical dominates -> lock to vertical, offsetX stays exactly where it was;
            // 2) horizontal travels past the deadzone AND clearly dominates -> unlock sideways pan.
            if (!panHorizontalUnlocked && !panAxisLockedY) {
              if (totalDy > verticalLockPx && totalDy >= totalDx * 1.4f) {
                panAxisLockedY = true
              } else if (totalDx >= horizontalDeadzonePx && totalDx > totalDy * 1.15f) {
                panHorizontalUnlocked = true
              }
            }
            if (panHorizontalUnlocked) {
              offsetX += dx
              clampPdfOffsetX(scaledPdfW)
            }
            // Otherwise offsetX is left untouched: never snap back to center.
          } else {
            offsetX += dx
          }
          offsetY += dy
          lastPanX = x
          lastPanY = y
          updateReportedPage()
          invalidate()
          return true
        }
        val idx = event.findPointerIndex(activeDrawPointerId)
        if (idx < 0) return true

        if (effectiveTool == Tool.ERASER) {
          for (h in 0 until event.historySize) {
            eraseNear(
              screenToWorldX(event.getHistoricalX(idx, h)),
              screenToWorldY(event.getHistoricalY(idx, h)),
            )
          }
          eraseNear(screenToWorldX(event.getX(idx)), screenToWorldY(event.getY(idx)))
          return true
        }

        val live = liveStroke ?: return true
        for (h in 0 until event.historySize) {
          appendSample(
            live,
            screenToWorldX(event.getHistoricalX(idx, h)),
            screenToWorldY(event.getHistoricalY(idx, h)),
            event.getHistoricalPressure(idx, h),
          )
        }
        appendSample(
          live,
          screenToWorldX(event.getX(idx)),
          screenToWorldY(event.getY(idx)),
          event.getPressure(idx),
        )
        invalidate()
        return true
      }

      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        if (isPanning) {
          isPanning = false
          panAxisLockedY = false
          panHorizontalUnlocked = false
          // Keep the parked horizontal position (no re-centering); only double-tap /
          // fitPdfToWidth() re-centers the page. Persist the viewport for next open.
          if (pdfRenderer != null) {
            saveViewportState()
            // Pan settled: refresh the zoomed viewport slice after a short debounce.
            schedulePdfResolutionRefresh(140L)
          }
          return true
        }
        if (effectiveTool == Tool.ERASER) {
          activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
          saveStrokes()
          return true
        }
        val finished = liveStroke
        liveStroke = null
        activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
        if (finished != null && finished.points.isNotEmpty() && actionMasked == MotionEvent.ACTION_UP) {
          strokes.add(finished)
          lastStrokeCommittedAt = System.currentTimeMillis()
          lastCommittedStrokeWasTap = finished.points.size <= 3
          notifyHistory()
          saveStrokes()
        }
        invalidate()
        return true
      }
    }
    return true
  }

  // =====================================================================
  // Native text selection (划词) — 文字层懒加载、命中测试、选区与手柄绘制
  // =====================================================================

  private fun currentVisiblePageIndex(): Int {
    if (pdfRenderer == null || pdfPageCount <= 0) return 0
    return (pageNumber - 1).coerceIn(0, pdfPageCount - 1)
  }

  private fun pageTextFor(pageIndex: Int): PdfPageText? {
    if (pageIndex < 0) return null
    return textCache.get(pageIndex)
  }

  /** 懒加载某一页的文字层：磁盘缓存 → 平台 API（35+）→ PdfBox 回退；完成后回调宿主。 */
  private fun ensurePageTextLoaded(pageIndex: Int) {
    val path = pdfPath
    if (pdfRenderer == null || path.isNullOrBlank() || pageIndex < 0 || pageIndex >= pdfPageCount) return
    if (textCache.get(pageIndex) != null || textLoadedPages.contains(pageIndex) || textLoadingPages.contains(pageIndex)) return
    textLoadingPages.add(pageIndex)
    val safeDoc = docId.replace(Regex("[^a-zA-Z0-9_-]"), "_")
    try {
      pdfExecutor.execute {
        var result: PdfPageText? = null
        try {
          val cached = PdfTextExtractor.readCache(context, safeDoc, pageIndex)
          if (cached != null) {
            result = cached
          } else {
            if (Build.VERSION.SDK_INT >= 35) {
              synchronized(pdfLock) {
                val renderer = pdfRenderer
                if (renderer != null) {
                  try {
                    renderer.openPage(pageIndex).use { page ->
                      result = PdfTextExtractor.extractWithPlatformPage(page)
                    }
                  } catch (_: Exception) {
                    result = null
                  }
                }
              }
            }
            // 平台接口可能返回「有文字但 bounds 为空」（部分 ROM/PDF 如此），此时也回退 PdfBox 取几何坐标。
            if (result == null || result.isEmpty) {
              val boxResult = PdfTextExtractor.extractWithPdfBox(context, path, pageIndex)
              if (boxResult != null && !boxResult.isEmpty) result = boxResult
            }
            // 只缓存非空结果：空页（扫描件）每次进入划词模式时重试，避免永久锁死为「无文字」。
            if (result != null && !result.isEmpty) PdfTextExtractor.writeCache(context, safeDoc, pageIndex, result)
          }
        } catch (_: Exception) {
          result = null
        }
        val loaded = result
        post {
          textLoadingPages.remove(pageIndex)
          textLoadedPages.add(pageIndex)
          if (loaded != null) textCache.put(pageIndex, loaded)
          val hasText = loaded != null && !loaded.isEmpty
          onTextLayerState?.invoke(pageIndex + 1, hasText)
          if (selectMode && pageIndex == currentVisiblePageIndex()) {
            if (!hasText) showHint("本页没有可选文字（扫描件请用框选截图）")
            invalidate()
          }
        }
      }
    } catch (_: Exception) {
      textLoadingPages.remove(pageIndex)
    }
  }

  /** 屏幕坐标 → 命中的 (页下标, 字符下标)；命中不到文字返回 null。 */
  private fun hitTestChar(sx: Float, sy: Float): Pair<Int, Int>? {
    if (pdfRenderer == null || pdfPageCount <= 0) return null
    val wy = screenToWorldY(sy)
    var bestPage = -1
    var bestDist = Float.MAX_VALUE
    for (i in 0 until pdfPageCount) {
      val top = pageTops.getOrNull(i) ?: break
      val h = pageHeights.getOrNull(i) ?: break
      val dist = when {
        wy < top -> top - wy
        wy > top + h -> wy - (top + h)
        else -> 0f
      }
      if (dist < bestDist) {
        bestDist = dist
        bestPage = i
      }
    }
    if (bestPage < 0) return null
    val h = pageHeights.getOrNull(bestPage) ?: return null
    if (bestDist > h * 0.5f) return null
    val idx = hitTestCharOnPage(bestPage, sx, sy) ?: return null
    return bestPage to idx
  }

  /**
   * 页内最近字符（整页二维匹配）：垂直偏差加权 > 水平偏差。
   * 不依赖「行分组」的正确性——同一视觉行里混排不同字号/基线的文本（如行内代码）时，
   * 分组可能把一行拆成多段，只在单行内找 x 会把选区错误地收缩到行首。
   */
  private fun hitTestCharOnPage(pageIndex: Int, sx: Float, sy: Float): Int? {
    val page = pageTextFor(pageIndex) ?: return null
    if (page.isEmpty) return null
    val top = pageTops.getOrNull(pageIndex) ?: return null
    val h = pageHeights.getOrNull(pageIndex) ?: return null
    if (h <= 0f) return null
    val wx = screenToWorldX(sx).coerceIn(0f, pageWidthWorld)
    val wy = (screenToWorldY(sy) - top).coerceIn(0f, h)
    var bestIdx = -1
    var bestScore = Float.MAX_VALUE
    for (i in page.chars.indices) {
      val c = page.chars[i]
      val l = c.left * pageWidthWorld
      val r = c.right * pageWidthWorld
      val t = c.top * h
      val b = c.bottom * h
      val dx = when {
        wx < l -> l - wx
        wx > r -> wx - r
        else -> 0f
      }
      val dy = when {
        wy < t -> t - wy
        wy > b -> wy - b
        else -> 0f
      }
      // 垂直权重取 3：偏到相邻行时代价明显高于同行内横向偏移，但不会因字号差异漏掉同一视觉行。
      val score = dy * 3f + dx
      if (score < bestScore) {
        bestScore = score
        bestIdx = i
      }
    }
    return if (bestIdx >= 0) bestIdx else null
  }

  private fun isWordChar(ch: String): Boolean {
    if (ch.isEmpty()) return false
    val c = ch[0]
    return c.isLetterOrDigit() || c == '-' || c == '\''
  }

  private fun isCjkChar(ch: String): Boolean {
    if (ch.isEmpty()) return false
    return ch[0].code >= 0x2E80
  }

  /** 点按选词：英文/数字向两侧扩展到完整单词，中文单字成词。 */
  private fun wordRangeAt(page: PdfPageText, index: Int): IntRange {
    val chars = page.chars
    if (index !in chars.indices) return index..index
    val ch = chars[index]
    if (isCjkChar(ch.ch) || !isWordChar(ch.ch)) return index..index
    var s = index
    while (s - 1 >= 0 && chars[s - 1].line == ch.line && isWordChar(chars[s - 1].ch) && !isCjkChar(chars[s - 1].ch)) s--
    var e = index
    while (e + 1 < chars.size && chars[e + 1].line == ch.line && isWordChar(chars[e + 1].ch) && !isCjkChar(chars[e + 1].ch)) e++
    return s..e
  }

  private fun selectionRange(): IntRange? {
    if (selPageIndex < 0 || selAnchor < 0 || selFocus < 0) return null
    val page = pageTextFor(selPageIndex) ?: return null
    if (page.isEmpty) return null
    val a = selAnchor.coerceIn(0, page.chars.size - 1)
    val f = selFocus.coerceIn(0, page.chars.size - 1)
    return minOf(a, f)..maxOf(a, f)
  }

  fun hasTextSelection(): Boolean = selectionRange() != null

  fun selectedText(): String {
    val page = pageTextFor(selPageIndex) ?: return ""
    val r = selectionRange() ?: return ""
    return page.selectionText(r.first, r.last)
  }

  /** 选区按行合并后的归一化矩形（与桌面/WebView 高亮 geometry rects 同格式）。 */
  fun selectedRectsNormalized(): List<RectF> {
    val page = pageTextFor(selPageIndex) ?: return emptyList()
    val r = selectionRange() ?: return emptyList()
    return page.selectionRects(r.first, r.last)
  }

  fun selectedPageOneBased(): Int = selPageIndex + 1

  fun clearTextSelection() {
    val had = selPageIndex >= 0 && selAnchor >= 0 && selFocus >= 0
    selPageIndex = -1
    selAnchor = -1
    selFocus = -1
    selTouchMode = 0
    selDownIndex = -1
    selMoved = false
    if (had) onTextSelectionChanged?.invoke(false)
    invalidate()
  }

  private fun notifySelectionChanged() {
    onTextSelectionChanged?.invoke(hasTextSelection())
  }

  /** 保存高亮后本地先行叠加显示（与桌面高亮同格式的归一化 rects），不等数据库回读。 */
  fun addLocalHighlight(pageOneBased: Int, rectsNormalized: List<RectF>, color: Int) {
    if (rectsNormalized.isEmpty()) return
    val list = ArrayList<DesktopAnnotation>(desktopAnnotations.size + 1)
    list.addAll(desktopAnnotations)
    list.add(
      DesktopAnnotation(
        "local_${System.currentTimeMillis()}",
        pageOneBased,
        "highlight",
        color,
        2f,
        emptyList(),
        rectsNormalized.map { RectF(it) },
      ),
    )
    desktopAnnotations = list
    invalidate()
  }

  private fun handleSelectTouch(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        selDownX = event.x
        selDownY = event.y
        selMoved = false
        val handles = selectionHandleScreenPoints()
        if (handles != null) {
          val r = dpToPx(26f)
          val dStart = hypot(event.x - handles[0].x, event.y - handles[0].y)
          val dEnd = hypot(event.x - handles[1].x, event.y - handles[1].y)
          if (dStart <= r && dStart <= dEnd) {
            selTouchMode = 2
            return true
          }
          if (dEnd <= r) {
            selTouchMode = 3
            return true
          }
        }
        val hit = hitTestChar(event.x, event.y)
        if (hit == null) {
          if (hasTextSelection()) clearTextSelection()
          if (textCache.get(currentVisiblePageIndex()) == null) showHint("文字层加载中，请稍候…")
          return true
        }
        selPageIndex = hit.first
        selAnchor = hit.second
        selFocus = hit.second
        selDownIndex = hit.second
        selTouchMode = 1
        notifySelectionChanged()
        invalidate()
        return true
      }
      MotionEvent.ACTION_MOVE -> {
        if (selTouchMode == 0) return true
        if (selTouchMode == 1) {
          if (!selMoved && hypot(event.x - selDownX, event.y - selDownY) > selectTouchSlopPx) selMoved = true
          if (!selMoved) return true
        }
        val idx = hitTestCharOnPage(selPageIndex, event.x, event.y) ?: return true
        when (selTouchMode) {
          1 -> selFocus = idx
          2 -> selAnchor = idx
          3 -> selFocus = idx
        }
        invalidate()
        return true
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        if (selTouchMode == 0) return true
        val mode = selTouchMode
        selTouchMode = 0
        if (event.actionMasked == MotionEvent.ACTION_CANCEL) {
          invalidate()
          return true
        }
        if (mode == 1 && !selMoved) {
          val page = pageTextFor(selPageIndex)
          if (page != null && selDownIndex in page.chars.indices) {
            val range = wordRangeAt(page, selDownIndex)
            selAnchor = range.first
            selFocus = range.last
            performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS)
          }
        }
        notifySelectionChanged()
        invalidate()
        return true
      }
    }
    return true
  }

  /** 选区高亮（世界坐标，随页面缩放/平移）。 */
  private fun drawTextSelection(canvas: Canvas) {
    if (pdfRenderer == null) return
    val page = pageTextFor(selPageIndex) ?: return
    val range = selectionRange() ?: return
    val top = pageTops.getOrNull(selPageIndex) ?: return
    val h = pageHeights.getOrNull(selPageIndex) ?: return
    val rects = page.selectionRects(range.first, range.last)
    for (r in rects) {
      selRectTmp.set(r.left * pageWidthWorld, top + r.top * h, r.right * pageWidthWorld, top + r.bottom * h)
      canvas.drawRoundRect(selRectTmp, 4f, 4f, selHighlightPaint)
    }
  }

  /** 首尾手柄的屏幕坐标（起点=首行左下，终点=末行右下）。 */
  private fun selectionHandleScreenPoints(): Array<PointF>? {
    if (pdfRenderer == null) return null
    val page = pageTextFor(selPageIndex) ?: return null
    val range = selectionRange() ?: return null
    val top = pageTops.getOrNull(selPageIndex) ?: return null
    val h = pageHeights.getOrNull(selPageIndex) ?: return null
    val rects = page.selectionRects(range.first, range.last)
    if (rects.isEmpty()) return null
    val first = rects.first()
    val last = rects.last()
    val startWx = first.left * pageWidthWorld
    val startWy = top + first.bottom * h
    val endWx = last.right * pageWidthWorld
    val endWy = top + last.bottom * h
    return arrayOf(
      PointF(startWx * scale + offsetX, startWy * scale + offsetY),
      PointF(endWx * scale + offsetX, endWy * scale + offsetY),
    )
  }

  private fun drawSelectionHandles(canvas: Canvas) {
    val handles = selectionHandleScreenPoints() ?: return
    val r = dpToPx(9f)
    val stem = dpToPx(5f)
    for (p in handles) {
      canvas.drawLine(p.x, p.y - stem, p.x, p.y, selHandleStrokePaint)
      canvas.drawCircle(p.x, p.y, r, selHandleFillPaint)
      canvas.drawCircle(p.x, p.y, r, selHandleStrokePaint)
    }
  }

  private fun appendSample(stroke: InkStroke, wx: Float, wy: Float, wp: Float) {
    val last = stroke.points.lastOrNull()
    if (last != null) {
      val minDist = 1.2f / scale
      if (abs(last.x - wx) < minDist && abs(last.y - wy) < minDist) return
    }
    stroke.points.add(InkPoint(wx, wy, wp))
  }

  private fun eraseNear(wx: Float, wy: Float) {
    val radius = max(16f, 24f / scale)
    var removed = false
    val iter = strokes.iterator()
    while (iter.hasNext()) {
      val stroke = iter.next()
      if (stroke.points.any { pt -> hypot(pt.x - wx, pt.y - wy) <= radius }) {
        iter.remove()
        lastEraseBatch.add(stroke)
        lastEraseAt = System.currentTimeMillis()
        removed = true
      }
    }

    // Also allow erasing synced desktop annotations (both PDF pages and scratchbook pages).
    val currentDesktop = desktopAnnotations
    if (currentDesktop.isNotEmpty()) {
      val hitIds = mutableListOf<String>()
      val remaining = ArrayList<DesktopAnnotation>(currentDesktop.size)
      for (anno in currentDesktop) {
        val (pageTop, pageH) = if (pdfRenderer != null) {
          val pIdx = anno.pageNumber - 1
          if (pIdx < 0 || pIdx >= pageTops.size || pIdx >= pageHeights.size) {
            remaining.add(anno)
            continue
          }
          pageTops[pIdx] to pageHeights[pIdx]
        } else {
          if (anno.pageNumber != pageNumber) {
            remaining.add(anno)
            continue
          }
          0f to (pageWidthWorld * defaultAspect)
        }
        val hitPt = anno.points.any { (nx, ny) ->
          val ax = nx * pageWidthWorld
          val ay = pageTop + ny * pageH
          hypot(ax - wx, ay - wy) <= radius
        }
        val hitRect = anno.rects.any { r ->
          wx >= r.left * pageWidthWorld - radius &&
            wx <= r.right * pageWidthWorld + radius &&
            wy >= pageTop + r.top * pageH - radius &&
            wy <= pageTop + r.bottom * pageH + radius
        }
        if (hitPt || hitRect) {
          hitIds.add(anno.id)
          removed = true
        } else {
          remaining.add(anno)
        }
      }
      if (hitIds.isNotEmpty()) {
        desktopAnnotations = remaining
        softDeleteDesktopAnnotationsAsync(hitIds)
      }
    }

    if (removed) {
      notifyHistory()
      invalidate()
    }
  }

  private fun readPendingDeletedAnnotationIds(): MutableSet<String> {
    val result = LinkedHashSet<String>()
    try {
      val raw = context
        .getSharedPreferences(NativeInkActivity.PREFS_INK, Context.MODE_PRIVATE)
        .getString("pending_deleted_annotations_json", null)
        ?: return result
      val arr = JSONArray(raw)
      for (i in 0 until arr.length()) {
        val id = arr.optString(i, "").trim()
        if (id.isNotEmpty()) result.add(id)
      }
    } catch (_: Exception) {
    }
    return result
  }

  /**
   * Queues erased desktop annotation IDs for MainActivity → Rust `delete_annotation`
   * instead of opening a second read-write SQLite connection to `noteforge.db`.
   */
  private fun softDeleteDesktopAnnotationsAsync(ids: List<String>) {
    if (ids.isEmpty()) return
    pdfExecutor.execute {
      synchronized(InkCanvasView::class.java) {
        try {
          val merged = readPendingDeletedAnnotationIds()
          for (id in ids) {
            val trimmed = id.trim()
            if (trimmed.isNotEmpty()) merged.add(trimmed)
          }
          val arr = JSONArray()
          for (id in merged) arr.put(id)
          context
            .getSharedPreferences(NativeInkActivity.PREFS_INK, Context.MODE_PRIVATE)
            .edit()
            .putString("pending_deleted_annotations_json", arr.toString())
            .apply()
        } catch (_: Exception) {
        }
      }
    }
  }

  private fun strokesFile(): File {
    val dir = File(context.filesDir.parentFile ?: context.filesDir, "noteforge_ink")
    if (!dir.exists()) dir.mkdirs()
    val safeDoc = docId.replace(Regex("[^a-zA-Z0-9_-]"), "_")
    val suffix = if (pdfRenderer != null) "continuous" else "p$pageNumber"
    return File(dir, "${safeDoc}_${suffix}.json")
  }

  private fun saveStrokes() {
    try {
      val arr = JSONArray()
      for (s in strokes) {
        val obj = JSONObject()
        obj.put("tool", s.tool.name)
        obj.put("color", s.color)
        obj.put("width", s.baseWidth.toDouble())
        val ptsArr = JSONArray()
        for (pt in s.points) {
          val pObj = JSONArray()
          pObj.put(pt.x.toDouble())
          pObj.put(pt.y.toDouble())
          pObj.put(pt.p.toDouble())
          ptsArr.put(pObj)
        }
        obj.put("points", ptsArr)
        arr.put(obj)
      }
      val root = JSONObject()
      root.put("version", 1)
      root.put("strokes", arr)
      strokesFile().writeText(root.toString())
    } catch (_: Exception) {
    }
  }

  private fun loadStrokes() {
    strokes.clear()
    redoStack.clear()
    try {
      val file = strokesFile()
      if (!file.exists()) {
        notifyHistory()
        return
      }
      val root = JSONObject(file.readText())
      val arr = root.optJSONArray("strokes") ?: JSONArray()
      for (i in 0 until arr.length()) {
        val obj = arr.getJSONObject(i)
        val tool = try {
          Tool.valueOf(obj.optString("tool", "PEN"))
        } catch (_: Exception) {
          Tool.PEN
        }
        val color = obj.optInt("color", Color.parseColor("#142238"))
        val width = obj.optDouble("width", 4.5).toFloat()
        val ptsArr = obj.optJSONArray("points") ?: JSONArray()
        val pts = mutableListOf<InkPoint>()
        for (j in 0 until ptsArr.length()) {
          val pObj = ptsArr.getJSONArray(j)
          pts.add(
            InkPoint(
              pObj.getDouble(0).toFloat(),
              pObj.getDouble(1).toFloat(),
              pObj.optDouble(2, 0.5).toFloat(),
            ),
          )
        }
        if (pts.isNotEmpty()) {
          strokes.add(InkStroke(tool, color, width, pts))
        }
      }
    } catch (_: Exception) {
    }
    notifyHistory()
  }

  /**
   * Loads synced desktop WebView annotations (`annotations` table in `noteforge.db`)
   * in read-only mode so desktop handwriting & highlights overlay cleanly on the
   * Android native PDF canvas without mutating either format.
   */
  /** 热复用场景（从 WebView 划词页切回原生手写）重新加载桌面/划词侧新增的高亮与批注。 */
  fun reloadDesktopAnnotations() {
    loadDesktopAnnotationsAsync()
  }

  private fun loadDesktopAnnotationsAsync() {
    if (docId.isBlank()) return
    pdfExecutor.execute {
      val parsed = mutableListOf<DesktopAnnotation>()
      val candidates = listOf(
        File(context.filesDir, "noteforge.db"),
        File(context.filesDir.parentFile ?: context.filesDir, "noteforge.db"),
      )
      val dbFile = candidates.firstOrNull { it.isFile } ?: return@execute
      var db: SQLiteDatabase? = null
      try {
        db = SQLiteDatabase.openDatabase(
          dbFile.absolutePath,
          null,
          SQLiteDatabase.OPEN_READONLY or SQLiteDatabase.NO_LOCALIZED_COLLATORS,
        )
        db.rawQuery(
          "SELECT id, page_number, anno_type, color, geometry_json FROM annotations " +
            "WHERE document_id = ? AND deleted_at IS NULL AND anno_type IN ('ink', 'highlight', 'underline')",
          arrayOf(docId),
        ).use { cursor ->
          val pendingDeleted = readPendingDeletedAnnotationIds()
          while (cursor.moveToNext()) {
            val annoId = cursor.getString(0) ?: continue
            if (pendingDeleted.contains(annoId)) continue
            val pageNum = cursor.getInt(1)
            val annoType = cursor.getString(2) ?: "ink"
            val colorStr = cursor.getString(3) ?: "#142238"
            val geomStr = cursor.getString(4) ?: continue
            val colorInt = try {
              Color.parseColor(colorStr)
            } catch (_: Exception) {
              Color.parseColor("#142238")
            }
            val obj = try {
              JSONObject(geomStr)
            } catch (_: Exception) {
              continue
            }
            val rects = mutableListOf<RectF>()
            val rectsArr = obj.optJSONArray("rects")
            if (rectsArr != null) {
              for (k in 0 until rectsArr.length()) {
                val rObj = rectsArr.optJSONObject(k) ?: continue
                val x = rObj.optDouble("x", 0.0).toFloat().coerceIn(0f, 1f)
                val y = rObj.optDouble("y", 0.0).toFloat().coerceIn(0f, 1f)
                val w = rObj.optDouble("w", 0.0).toFloat().coerceIn(0f, 1f)
                val h = rObj.optDouble("h", 0.0).toFloat().coerceIn(0f, 1f)
                if (w > 0f && h > 0f) rects.add(RectF(x, y, x + w, y + h))
              }
            }
            val pts = mutableListOf<Pair<Float, Float>>()
            val ptsArr = obj.optJSONArray("points")
            if (ptsArr != null) {
              for (k in 0 until ptsArr.length()) {
                val pair = ptsArr.optJSONArray(k) ?: continue
                if (pair.length() < 2) continue
                val x = pair.optDouble(0, 0.0).toFloat().coerceIn(0f, 1f)
                val y = pair.optDouble(1, 0.0).toFloat().coerceIn(0f, 1f)
                pts.add(x to y)
              }
            }
            val strokeW = obj.optDouble("width", 2.0).toFloat().coerceAtLeast(1f)
            if (rects.isNotEmpty() || pts.isNotEmpty()) {
              parsed.add(DesktopAnnotation(annoId, pageNum, annoType, colorInt, strokeW, pts, rects))
            }
          }
        }
      } catch (_: Exception) {
        // Read-only overlay is best-effort; never disrupt native drawing.
      } finally {
        try {
          db?.close()
        } catch (_: Exception) {
        }
      }
      if (parsed.isNotEmpty()) {
        desktopAnnotations = parsed
        postInvalidate()
      }
    }
  }

  private fun drawDesktopAnnotationsForPage(
    canvas: Canvas,
    oneBasedPage: Int,
    pageTop: Float,
    pageHeight: Float,
  ) {
    val list = desktopAnnotations
    if (list.isEmpty()) return
    for (anno in list) {
      if (anno.pageNumber != oneBasedPage) continue
      if (anno.rects.isNotEmpty()) {
        desktopHighlightPaint.color = anno.color
        desktopHighlightPaint.alpha = 82
        for (r in anno.rects) {
          canvas.drawRect(
            r.left * pageWidthWorld,
            pageTop + r.top * pageHeight,
            r.right * pageWidthWorld,
            pageTop + r.bottom * pageHeight,
            desktopHighlightPaint,
          )
        }
      }
      if (anno.points.isNotEmpty()) {
        desktopStrokePaint.color = anno.color
        desktopStrokePaint.alpha = if (anno.annoType == "highlight") 92 else 255
        desktopStrokePaint.strokeWidth = anno.width * 1.35f
        if (anno.points.size == 1) {
          val (nx, ny) = anno.points[0]
          canvas.drawPoint(nx * pageWidthWorld, pageTop + ny * pageHeight, desktopStrokePaint)
        } else {
          desktopPathTmp.reset()
          val first = anno.points[0]
          desktopPathTmp.moveTo(first.first * pageWidthWorld, pageTop + first.second * pageHeight)
          for (idx in 1 until anno.points.size) {
            val prev = anno.points[idx - 1]
            val curr = anno.points[idx]
            val px = prev.first * pageWidthWorld
            val py = pageTop + prev.second * pageHeight
            val cx = curr.first * pageWidthWorld
            val cy = pageTop + curr.second * pageHeight
            desktopPathTmp.quadTo(px, py, (px + cx) / 2f, (py + cy) / 2f)
          }
          val last = anno.points.last()
          desktopPathTmp.lineTo(last.first * pageWidthWorld, pageTop + last.second * pageHeight)
          canvas.drawPath(desktopPathTmp, desktopStrokePaint)
        }
      }
    }
  }

  companion object {
    /** Shared with NativeInkActivity / MainActivity so the three Activities never drift. */
    const val PREFS_INK = "noteforge_ink_prefs"
    /** One-shot page-jump contract written by MainActivity.openInkWithPdfAtPage (reader → native ink). */
    const val KEY_PENDING_FORCE_PAGE_DOC = "pending_force_page_doc"
    const val KEY_PENDING_FORCE_PAGE_NUM = "pending_force_page_num"
    /** At most 2 pages hold a hi-res viewport tile at once (~24 MB each worst case). */
    private const val MAX_HI_RES_TILE_PAGES = 2
  }
}

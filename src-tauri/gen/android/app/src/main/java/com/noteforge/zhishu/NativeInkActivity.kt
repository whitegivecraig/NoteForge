package com.noteforge.zhishu

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.InputDevice
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import java.io.File
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Fullscreen native Kotlin handwriting activity (TouchNotes-style shell).
 * Zero WebView overhead: instant startup, infinite zoom/pan canvas, stylus pressure, palm rejection.
 */
class NativeInkActivity : AppCompatActivity() {

  companion object {
    const val EXTRA_DOC_ID = "doc_id"
    const val EXTRA_TITLE = "title"
    const val EXTRA_PAGE = "page"
    const val EXTRA_PDF_PATH = "pdf_path"

    const val PREFS_INK = "noteforge_ink_prefs"
    /** v1.2.0 划词：原生手写页把「打开划词阅读器」的请求写在这里，MainActivity.onResume 读取并转交 WebView。 */
    const val KEY_PENDING_SELECT_READER = "pending_select_reader_json"
    private const val PREFS_HARNESS_BRIDGE = "noteforge_harness_bridge"
    private const val KEY_CUSTOM_STYLUS_KEYCODE = "custom_stylus_keycode"
    private const val KEY_CUSTOM_STYLUS_SCANCODE = "custom_stylus_scancode"

    /** Built-in key codes commonly emitted by stylus barrel buttons / side keys. */
    private val BUILT_IN_STYLUS_KEY_CODES = setOf(
      KeyEvent.KEYCODE_STYLUS_BUTTON_PRIMARY,   // 308
      KeyEvent.KEYCODE_STYLUS_BUTTON_SECONDARY, // 309
      KeyEvent.KEYCODE_STYLUS_BUTTON_TERTIARY,  // 310
      KeyEvent.KEYCODE_STYLUS_BUTTON_TAIL,      // 311
      308, 309, 310, 311,                       // raw ints for vendor ROM compatibility
      KeyEvent.KEYCODE_BUTTON_1,
      KeyEvent.KEYCODE_BUTTON_2,
      KeyEvent.KEYCODE_BUTTON_A,
      KeyEvent.KEYCODE_BUTTON_B,
      KeyEvent.KEYCODE_F18,
      KeyEvent.KEYCODE_F19,
      KeyEvent.KEYCODE_F20,
      KeyEvent.KEYCODE_F21,
      KeyEvent.KEYCODE_F22,
      KeyEvent.KEYCODE_F23,
      KeyEvent.KEYCODE_F24,
    )
  }

  private lateinit var inkView: InkCanvasView
  private var refreshRailFn: ((InkCanvasView.Tool) -> Unit)? = null
  private var currentPage = 1
  private var totalPages = 0
  private var docId: String = "default"
  private var docTitle: String = "手写演算本"
  private var pdfPath: String? = null
  private var railUndoBtn: TextView? = null
  private var railRedoBtn: TextView? = null
  private var railClearBtn: TextView? = null

  // Stylus barrel-button capture state (single-shot key capture from settings dialog)
  private var capturingStylusKey = false
  private var stylusCaptureDialog: AlertDialog? = null
  private var stylusBindingLabel: TextView? = null
  private var stylusCaptureConsumedAt = 0L

  private val penColors = listOf(
    Color.parseColor("#142238"),
    Color.parseColor("#A8422D"),
    Color.parseColor("#3D5D82"),
    Color.parseColor("#F59E0B"),
  )
  private val penWidths = listOf(2.5f, 4.5f, 8.5f)

  override fun onCreate(savedInstanceState: Bundle?) {
    val paperColor = Color.parseColor("#F4F0E8")
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.light(paperColor, paperColor),
      navigationBarStyle = SystemBarStyle.light(paperColor, paperColor),
    )
    super.onCreate(savedInstanceState)

    docId = intent.getStringExtra(EXTRA_DOC_ID) ?: "default"
    val title = intent.getStringExtra(EXTRA_TITLE) ?: "手写演算本"
    docTitle = title
    pdfPath = intent.getStringExtra(EXTRA_PDF_PATH)?.takeIf { it.isNotBlank() }
    currentPage = max(1, intent.getIntExtra(EXTRA_PAGE, 1))

    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(paperColor)
    }

    ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
      )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }

    val zoomLabel = TextView(this).apply {
      text = "100%"
      textSize = 12f
      setTextColor(Color.parseColor("#334155"))
      typeface = Typeface.MONOSPACE
      setPadding(dp(10), dp(4), dp(10), dp(4))
      background = pillBg(Color.WHITE, Color.parseColor("#1A142238"))
      setOnClickListener { inkView.resetView() }
    }

    val pageLabel = TextView(this).apply {
      text = "第 $currentPage 页"
      textSize = 12f
      typeface = Typeface.DEFAULT_BOLD
      setTextColor(Color.parseColor("#334155"))
      setPadding(dp(8), dp(4), dp(8), dp(4))
      background = pillBg(Color.WHITE, Color.parseColor("#1A142238"))
      setOnClickListener { showJumpPageDialog() }
    }

    val undoBtn = iconTextBtn("↶", "撤销") { inkView.undo() }
    val redoBtn = iconTextBtn("↷", "重做") { inkView.redo() }
    val clearBtn = iconTextBtn("清空", "清空本页") {
      AlertDialog.Builder(this)
        .setTitle("清空手写笔迹")
        .setMessage("确定要清空当前画布上的所有手写笔迹吗？")
        .setNegativeButton("取消", null)
        .setPositiveButton("确定清空") { _, _ -> inkView.clearPage() }
        .show()
    }
    val cropBtn = iconTextBtn("框选截图", "长按或点此框选题目区域，可交给 Harness 解题或存为摘录笔记") {
      inkView.cropMode = !inkView.cropMode
    }
    val harnessBtn = iconTextBtn("交给 Harness", "交给 Harness 整理当前页（含手写批注截图）") { showHarnessDialog() }
    val settingsBtn = iconTextBtn("⚙", "设置") { showSettingsDialog() }
    val palmBadge = TextView(this).apply {
      text = "触控笔就绪"
      textSize = 10f
      setTextColor(Color.parseColor("#64748B"))
      setPadding(dp(6), dp(2), dp(6), dp(2))
      visibility = View.GONE
    }

    inkView = InkCanvasView(
      context = this,
      docId = docId,
      pageNumber = currentPage,
      pdfPath = pdfPath,
      onScaleChanged = { scale ->
        zoomLabel.text = "${(scale * 100f).roundToInt()}%"
      },
      onHistoryChanged = { canUndo, canRedo ->
        undoBtn.alpha = if (canUndo) 1f else 0.35f
        redoBtn.alpha = if (canRedo) 1f else 0.35f
        railUndoBtn?.alpha = if (canUndo) 1f else 0.35f
        railRedoBtn?.alpha = if (canRedo) 1f else 0.35f
        railClearBtn?.alpha = if (canUndo) 1f else 0.35f
      },
      onToolChanged = { tool ->
        refreshRailFn?.invoke(tool)
      },
      onPalmModeChanged = { active ->
        palmBadge.visibility = if (active) View.VISIBLE else View.GONE
        palmBadge.text = "防误触已开启"
      },
      onPdfMetaChanged = { curPage, count ->
        currentPage = curPage
        totalPages = count
        pageLabel.text = "$currentPage / $totalPages"
      },
    )

    // Discoverability: default single-finger behavior is canvas panning (safe for stylus
    // palm rejection), which makes the pen look broken on finger-only tablets. Explain it
    // once, then remember the hint was shown.
    if (inkView.fingerMode == InkCanvasView.FingerMode.PAN) {
      val hintPrefs = getSharedPreferences("noteforge_ink_prefs", MODE_PRIVATE)
      if (!hintPrefs.getBoolean("finger_pan_hint_shown_v1", false)) {
        hintPrefs.edit().putBoolean("finger_pan_hint_shown_v1", true).apply()
        Toast.makeText(
          this,
          "当前单指为拖拽画布；如需手指书写，请点右上角 ⚙ 切换为「手写画笔」",
          Toast.LENGTH_LONG,
        ).show()
      }
    }

    inkView.onCropReady = { rect ->
      // View.draw() must run on the UI thread; crop the bitmap here, then hand it
      // off to a background thread for PNG encoding (never capture off-main-thread).
      runOnUiThread {
        val bmp = inkView.captureRegionBitmapOnUi(rect)
        if (bmp == null) {
          Toast.makeText(
            this,
            "区域截图失败：选区过小或画布尚未就绪，请重新框选",
            Toast.LENGTH_LONG,
          ).show()
        } else {
          showCropResultDialog(bmp)
        }
      }
    }
    inkView.onCropModeChanged = { active ->
      cropBtn.setTextColor(
        if (active) Color.parseColor("#B45309") else Color.parseColor("#334155"),
      )
      cropBtn.text = if (active) "取消框选" else "框选截图"
      if (active) {
        Toast.makeText(this, "拖动框选区域，松手可交给 Harness 或截图记笔记", Toast.LENGTH_SHORT).show()
      }
    }

    // Slim top bar (48dp)
    val topBar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setBackgroundColor(Color.parseColor("#FAF7F0"))
      setPadding(dp(8), 0, dp(10), 0)
      layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        dp(48),
      )

      val backBtn = TextView(context).apply {
        text = "‹"
        textSize = 26f
        setTextColor(Color.parseColor("#142238"))
        gravity = Gravity.CENTER
        layoutParams = LinearLayout.LayoutParams(dp(38), dp(38))
        setOnClickListener { finish() }
      }
      addView(backBtn)

      val titleView = TextView(context).apply {
        text = title
        textSize = 14f
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(Color.parseColor("#142238"))
        maxLines = 1
        ellipsize = android.text.TextUtils.TruncateAt.END
        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
          marginStart = dp(4)
          marginEnd = dp(8)
        }
      }
      addView(titleView)

      val actionsRow = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
      }
      actionsRow.addView(palmBadge)
      actionsRow.addView(spacer(dp(6)))
      actionsRow.addView(zoomLabel)
      actionsRow.addView(spacer(dp(6)))

      val prevPageBtn = smallNavBtn("‹") {
        if (currentPage > 1) {
          currentPage -= 1
          pageLabel.text = if (totalPages > 0) "$currentPage / $totalPages" else "第 $currentPage 页"
          inkView.switchPage(currentPage)
        }
      }
      val nextPageBtn = smallNavBtn("›") {
        if (totalPages == 0 || currentPage < totalPages) {
          currentPage += 1
          pageLabel.text = if (totalPages > 0) "$currentPage / $totalPages" else "第 $currentPage 页"
          inkView.switchPage(currentPage)
        }
      }
      actionsRow.addView(prevPageBtn)
      actionsRow.addView(pageLabel)
      actionsRow.addView(nextPageBtn)
      actionsRow.addView(spacer(dp(6)))
      actionsRow.addView(undoBtn)
      actionsRow.addView(redoBtn)
      actionsRow.addView(spacer(dp(4)))
      actionsRow.addView(clearBtn)
      actionsRow.addView(cropBtn)
      actionsRow.addView(harnessBtn)
      actionsRow.addView(settingsBtn)

      val actionsScroll = HorizontalScrollView(context).apply {
        isHorizontalScrollBarEnabled = false
        layoutParams = LinearLayout.LayoutParams(
          ViewGroup.LayoutParams.WRAP_CONTENT,
          ViewGroup.LayoutParams.MATCH_PARENT,
        )
        addView(
          actionsRow,
          FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
          ),
        )
      }
      addView(actionsScroll)
    }

    val divider = View(this).apply {
      setBackgroundColor(Color.parseColor("#18142238"))
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1)
    }

    // Body: Left vertical pen rail (48dp) + Infinite Native Canvas
    val body = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        0,
        1f,
      )
    }

    val rail = buildToolRail()
    val railDivider = View(this).apply {
      setBackgroundColor(Color.parseColor("#18142238"))
      layoutParams = LinearLayout.LayoutParams(1, ViewGroup.LayoutParams.MATCH_PARENT)
    }
    val canvasHolder = FrameLayout(this).apply {
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
      addView(
        inkView,
        FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT,
          ViewGroup.LayoutParams.MATCH_PARENT,
        ),
      )
    }

    body.addView(rail)
    body.addView(railDivider)
    body.addView(canvasHolder)

    root.addView(topBar)
    root.addView(divider)
    root.addView(body)
    setContentView(root)
  }

  /**
   * Full stylus barrel-button compatibility:
   *  - common built-in stylus/gamepad key codes (API 34+ stylus buttons + raw 308..311 + F18..F24)
   *  - user-calibrated keyCode / scanCode saved in noteforge_ink_prefs
   *  - any key event originating from a stylus-capable input device (pencil / stylus / pen)
   * System navigation keys are never intercepted. The 350ms debounce lives inside
   * InkCanvasView.triggerStylusShortcut() so duplicate reports only toggle once.
   */
  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (captureStylusKeyIfArmed(event)) return true
    if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
      val keyCode = event.keyCode
      if (!isSystemNavKey(keyCode)) {
        // Ignore the trailing half of the double-tap that was just captured.
        val coolingDown = System.currentTimeMillis() - stylusCaptureConsumedAt < 600L
        if (!coolingDown && isStylusShortcutKeyEvent(event)) {
          if (::inkView.isInitialized) {
            inkView.triggerStylusShortcut()
          }
          return true
        }
      }
    }
    return super.dispatchKeyEvent(event)
  }

  private fun captureStylusKeyIfArmed(event: KeyEvent): Boolean {
    if (!capturingStylusKey) return false
    if (event.action != KeyEvent.ACTION_DOWN || event.repeatCount != 0) return false
    val keyCode = event.keyCode
    if (isSystemNavKey(keyCode)) return false
    capturingStylusKey = false
    stylusCaptureConsumedAt = System.currentTimeMillis()
    stylusPrefs().edit()
      .putInt(KEY_CUSTOM_STYLUS_KEYCODE, keyCode)
      .putInt(KEY_CUSTOM_STYLUS_SCANCODE, event.scanCode)
      .apply()
    stylusCaptureDialog?.dismiss()
    stylusBindingLabel?.let { it.text = stylusBindingSummary() }
    Toast.makeText(
      this,
      "已记录笔杆双击按键：keyCode=$keyCode, scanCode=${event.scanCode}",
      Toast.LENGTH_LONG,
    ).show()
    return true
  }

  private fun isSystemNavKey(keyCode: Int): Boolean = when (keyCode) {
    KeyEvent.KEYCODE_BACK,
    KeyEvent.KEYCODE_HOME,
    KeyEvent.KEYCODE_VOLUME_UP,
    KeyEvent.KEYCODE_VOLUME_DOWN,
    KeyEvent.KEYCODE_POWER,
    KeyEvent.KEYCODE_APP_SWITCH,
    -> true
    else -> false
  }

  private fun isStylusShortcutKeyEvent(event: KeyEvent): Boolean {
    val keyCode = event.keyCode
    if (keyCode in BUILT_IN_STYLUS_KEY_CODES) return true

    val prefs = stylusPrefs()
    val savedKey = prefs.getInt(KEY_CUSTOM_STYLUS_KEYCODE, -1)
    val savedScan = prefs.getInt(KEY_CUSTOM_STYLUS_SCANCODE, -1)
    if (savedKey > 0 && keyCode == savedKey) return true
    if (savedScan > 0 && event.scanCode == savedScan) return true

    val device = event.device
    if (device != null) {
      val sources = device.sources
      if ((sources and InputDevice.SOURCE_STYLUS) == InputDevice.SOURCE_STYLUS) return true
      if ((sources and InputDevice.SOURCE_BLUETOOTH_STYLUS) == InputDevice.SOURCE_BLUETOOTH_STYLUS) return true
      val name = device.name?.lowercase() ?: ""
      if (name.contains("pencil") || name.contains("stylus") || name.contains("pen")) return true
    }
    return false
  }

  private fun stylusPrefs() = getSharedPreferences(PREFS_INK, MODE_PRIVATE)

  private fun stylusBindingSummary(): String {
    val prefs = stylusPrefs()
    val key = prefs.getInt(KEY_CUSTOM_STYLUS_KEYCODE, -1)
    val scan = prefs.getInt(KEY_CUSTOM_STYLUS_SCANCODE, -1)
    return if (key > 0 || scan > 0) {
      "当前绑定：keyCode=$key · scanCode=$scan"
    } else {
      "当前绑定：默认自动识别"
    }
  }

  private fun startStylusKeyCapture(label: TextView) {
    stylusBindingLabel = label
    capturingStylusKey = true
    val dialog = AlertDialog.Builder(this)
      .setTitle("捕获笔杆双击按键")
      .setMessage("请双击触控笔笔杆（或按下侧键）。检测到按键后会自动记录并保存到设置，仅捕获一次。")
      .setNegativeButton("取消") { _, _ -> capturingStylusKey = false }
      .setOnCancelListener { capturingStylusKey = false }
      .create()
    dialog.setOnKeyListener { _, _, event ->
      event != null && captureStylusKeyIfArmed(event)
    }
    dialog.setOnDismissListener {
      capturingStylusKey = false
      if (stylusCaptureDialog === dialog) stylusCaptureDialog = null
    }
    stylusCaptureDialog = dialog
    dialog.show()
  }

  override fun onPause() {
    super.onPause()
    if (::inkView.isInitialized) {
      inkView.persistNow()
    }
  }

  override fun onDestroy() {
    if (::inkView.isInitialized) {
      inkView.persistNow()
      inkView.closePdf()
    }
    super.onDestroy()
  }

  /**
   * 左侧笔栏（48dp 竖栏），与 WebView 阅读器的「手写工具栏」同一套顺序与样式：
   * 「划词」→ 笔 / 荧 / 擦 → 线宽 → 颜色 → 撤销 / 重做 / 清空。
   * 外面包一层 ScrollView：手机横屏等短屏也能上下滑动点到全部控件。
   */
  private fun buildToolRail(): ScrollView {
    var selectedTool = InkCanvasView.Tool.PEN
    var selectedColor = penColors[0]
    var selectedWidth = penWidths[1]

    val toolViews = mutableListOf<Pair<InkCanvasView.Tool, TextView>>()
    val widthViews = mutableListOf<Pair<Float, View>>()
    val colorViews = mutableListOf<Pair<Int, View>>()

    fun refreshRail() {
      for ((tool, view) in toolViews) {
        val active = tool == selectedTool
        view.background = if (active) {
          pillBg(Color.parseColor("#142238"), Color.TRANSPARENT)
        } else {
          null
        }
        view.setTextColor(if (active) Color.WHITE else Color.parseColor("#475569"))
      }
      for ((w, view) in widthViews) {
        val active = w == selectedWidth
        view.background = if (active) {
          pillBg(Color.WHITE, Color.parseColor("#33142238"))
        } else {
          null
        }
      }
      for ((c, view) in colorViews) {
        val active = c == selectedColor
        view.background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(c)
          setStroke(if (active) dp(3) else dp(1), if (active) Color.parseColor("#142238") else Color.parseColor("#22000000"))
        }
      }
    }

    refreshRailFn = { tool ->
      selectedTool = tool
      refreshRail()
    }

    val column = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setBackgroundColor(Color.parseColor("#FAF7F0"))
      setPadding(0, dp(10), 0, dp(10))
      layoutParams = FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      )

      // 划词：切到 WebView 阅读器的划词模式（同一文档、同一页），可选字高亮 / 摘录 / 入生词本 / 问 AI。
      // 空白手写本（无 PDF）没有文字层，不显示该按钮。
      if (!pdfPath.isNullOrBlank()) {
        val selectBtn = TextView(context).apply {
          text = "划词"
          contentDescription = "划词"
          textSize = 10.5f
          typeface = Typeface.DEFAULT_BOLD
          gravity = Gravity.CENTER
          setTextColor(Color.parseColor("#2F4F78"))
          background = pillBg(Color.parseColor("#1A3D5D82"), Color.parseColor("#333D5D82"))
          layoutParams = LinearLayout.LayoutParams(dp(38), dp(36)).apply {
            bottomMargin = dp(6)
          }
          setOnClickListener { openSelectReader() }
        }
        addView(selectBtn)
        addView(hairline())
      }

      val tools = listOf(
        InkCanvasView.Tool.PEN to "笔",
        InkCanvasView.Tool.HIGHLIGHTER to "荧",
        InkCanvasView.Tool.ERASER to "擦",
      )
      for ((tool, label) in tools) {
        val btn = TextView(context).apply {
          text = label
          textSize = 13f
          typeface = Typeface.DEFAULT_BOLD
          gravity = Gravity.CENTER
          layoutParams = LinearLayout.LayoutParams(dp(36), dp(36)).apply {
            bottomMargin = dp(6)
          }
          setOnClickListener {
            selectedTool = tool
            inkView.setTool(tool)
            refreshRail()
          }
        }
        toolViews.add(tool to btn)
        addView(btn)
      }

      addView(hairline())

      for (w in penWidths) {
        val holder = FrameLayout(context).apply {
          layoutParams = LinearLayout.LayoutParams(dp(34), dp(34)).apply {
            bottomMargin = dp(4)
          }
          val dot = View(context).apply {
            val size = dp((w * 1.8f + 3f).coerceAtMost(18f))
            layoutParams = FrameLayout.LayoutParams(size, size, Gravity.CENTER)
            background = GradientDrawable().apply {
              shape = GradientDrawable.OVAL
              setColor(Color.parseColor("#142238"))
            }
          }
          addView(dot)
          setOnClickListener {
            selectedWidth = w
            inkView.setStrokeWidth(w)
            refreshRail()
          }
        }
        widthViews.add(w to holder)
        addView(holder)
      }

      addView(hairline())

      for (c in penColors) {
        val swatch = View(context).apply {
          layoutParams = LinearLayout.LayoutParams(dp(26), dp(26)).apply {
            bottomMargin = dp(10)
          }
          setOnClickListener {
            selectedColor = c
            inkView.setColor(c)
            refreshRail()
          }
        }
        colorViews.add(c to swatch)
        addView(swatch)
      }

      // 与 WebView 阅读器左侧笔栏保持同一套：末尾放撤销 / 重做 / 清空，两端笔栏完全一致。
      addView(hairline())
      val undoRail = railActionBtn("↶", "撤销") { inkView.undo() }
      railUndoBtn = undoRail
      addView(undoRail)
      val redoRail = railActionBtn("↷", "重做") { inkView.redo() }
      railRedoBtn = redoRail
      addView(redoRail)
      val clearRail = railActionBtn("清", "清空本页") {
        AlertDialog.Builder(this@NativeInkActivity)
          .setTitle("清空手写笔迹")
          .setMessage("确定要清空当前画布上的所有手写笔迹吗？")
          .setNegativeButton("取消", null)
          .setPositiveButton("确定清空") { _, _ -> inkView.clearPage() }
          .show()
      }
      railClearBtn = clearRail
      addView(clearRail)

      refreshRail()
    }

    return ScrollView(this).apply {
      setBackgroundColor(Color.parseColor("#FAF7F0"))
      isVerticalScrollBarEnabled = false
      overScrollMode = View.OVER_SCROLL_NEVER
      layoutParams = LinearLayout.LayoutParams(dp(48), ViewGroup.LayoutParams.MATCH_PARENT)
      addView(column)
    }
  }

  /** 左侧笔栏底部的撤销 / 重做 / 清空小按钮（32dp，初始置灰，有笔迹后点亮）。 */
  private fun railActionBtn(label: String, desc: String, onClick: () -> Unit): TextView =
    TextView(this).apply {
      text = label
      contentDescription = desc
      textSize = 14f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setTextColor(Color.parseColor("#475569"))
      alpha = 0.35f
      layoutParams = LinearLayout.LayoutParams(dp(32), dp(32)).apply {
        bottomMargin = dp(6)
      }
      setOnClickListener { onClick() }
    }

  /**
   * v1.2.0 划词：原生手写页没有文字层，先落盘手写笔迹，再把「打开划词阅读器」的请求
   * 写进 SharedPreferences 并关闭本页；回到 MainActivity 后由 onResume 通过
   * window.__noteforgeNativeOpenSelect 交给前端，以划词模式打开同一文档、同一页。
   */
  private fun openSelectReader() {
    if (pdfPath.isNullOrBlank()) {
      Toast.makeText(this, "当前手写本没有 PDF 文字层，无法划词", Toast.LENGTH_SHORT).show()
      return
    }
    if (::inkView.isInitialized) {
      inkView.persistNow()
    }
    val payload = JSONObject().apply {
      put("docId", docId)
      put("title", docTitle)
      put("page", currentPage)
    }
    getSharedPreferences(PREFS_INK, MODE_PRIVATE)
      .edit()
      .putString(KEY_PENDING_SELECT_READER, payload.toString())
      .apply()
    finish()
  }

  private fun showJumpPageDialog() {
    val maxHint = if (totalPages > 0) "（1 ~ $totalPages）" else "（>= 1）"
    val input = EditText(this).apply {
      inputType = InputType.TYPE_CLASS_NUMBER
      setText(currentPage.toString())
      setSelection(text.length)
      hint = "输入页码 $maxHint"
      setPadding(dp(16), dp(12), dp(16), dp(12))
    }
    AlertDialog.Builder(this)
      .setTitle("跳转到指定页 $maxHint")
      .setView(input)
      .setNegativeButton("取消", null)
      .setPositiveButton("跳转") { _, _ ->
        val raw = input.text.toString().trim().toIntOrNull() ?: return@setPositiveButton
        val target = if (totalPages > 0) raw.coerceIn(1, totalPages) else max(1, raw)
        currentPage = target
        inkView.switchPage(target)
      }
      .show()
  }

  private fun showSettingsDialog() {
    val container = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(20), dp(10), dp(20), dp(14))
    }

    fun addChoiceRow(title: String, labels: Array<String>, activeIndex: Int, onPick: (Int) -> Unit) {
      container.addView(
        TextView(this).apply {
          text = title
          textSize = 12f
          typeface = Typeface.DEFAULT_BOLD
          setTextColor(Color.parseColor("#64748B"))
          setPadding(0, dp(12), 0, dp(6))
        },
      )
      val row = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
      }
      val buttons = mutableListOf<TextView>()
      fun refresh(selected: Int) {
        buttons.forEachIndexed { idx, tv ->
          val active = idx == selected
          tv.background = pillBg(
            if (active) Color.parseColor("#142238") else Color.parseColor("#F1EDE4"),
            Color.TRANSPARENT,
          )
          tv.setTextColor(if (active) Color.WHITE else Color.parseColor("#334155"))
        }
      }
      labels.forEachIndexed { idx, label ->
        val btn = TextView(this).apply {
          text = label
          textSize = 11.5f
          gravity = Gravity.CENTER
          setPadding(dp(4), dp(8), dp(4), dp(8))
          layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            if (idx > 0) marginStart = dp(5)
          }
          setOnClickListener {
            onPick(idx)
            refresh(idx)
          }
        }
        buttons.add(btn)
        row.addView(btn)
      }
      refresh(activeIndex)
      container.addView(row)
    }

    val fingerValues = arrayOf(InkCanvasView.FingerMode.PAN, InkCanvasView.FingerMode.DRAW)
    addChoiceRow(
      "单指触控行为（默认拖拽画布；手指书写请选「手写画笔」）",
      arrayOf("拖拽画布", "手写画笔"),
      fingerValues.indexOf(inkView.fingerMode).coerceAtLeast(0),
    ) { inkView.fingerMode = fingerValues[it] }

    val paperValues = arrayOf(
      InkCanvasView.PaperStyle.GRID,
      InkCanvasView.PaperStyle.DOTS,
      InkCanvasView.PaperStyle.RULED,
      InkCanvasView.PaperStyle.BLANK,
    )
    addChoiceRow(
      "纸张背景",
      arrayOf("方格", "点阵", "横线", "空白"),
      paperValues.indexOf(inkView.paperStyle).coerceAtLeast(0),
    ) { inkView.paperStyle = paperValues[it] }

    val spacingValues = arrayOf(
      InkCanvasView.GridSpacing.COMPACT,
      InkCanvasView.GridSpacing.NORMAL,
      InkCanvasView.GridSpacing.WIDE,
    )
    addChoiceRow(
      "网格密度",
      arrayOf("紧凑", "标准", "宽敞"),
      spacingValues.indexOf(inkView.gridSpacing).coerceAtLeast(1),
    ) { inkView.gridSpacing = spacingValues[it] }

    val pressureValues = arrayOf(
      InkCanvasView.PressureMode.OFF,
      InkCanvasView.PressureMode.SOFT,
      InkCanvasView.PressureMode.NORMAL,
      InkCanvasView.PressureMode.SHARP,
    )
    addChoiceRow(
      "触控笔压感曲线",
      arrayOf("关闭", "柔和", "标准", "锋利"),
      pressureValues.indexOf(inkView.pressureMode).coerceAtLeast(2),
    ) { inkView.pressureMode = pressureValues[it] }

    val dblValues = arrayOf(
      InkCanvasView.DoubleTapAction.FIT_SCREEN,
      InkCanvasView.DoubleTapAction.ZOOM,
      InkCanvasView.DoubleTapAction.TOGGLE_ERASER,
      InkCanvasView.DoubleTapAction.NONE,
    )
    addChoiceRow(
      "触控笔笔尖双击画布动作（手指双击固定铺满屏幕）",
      arrayOf("铺满屏幕", "放大倍率", "切换橡皮", "关闭"),
      dblValues.indexOf(inkView.doubleTapAction).coerceAtLeast(0),
    ) { inkView.doubleTapAction = dblValues[it] }

    val zoomValues = floatArrayOf(1.8f, 2.2f, 3.0f)
    val currentZoomIdx = zoomValues.indices.minByOrNull {
      kotlin.math.abs(zoomValues[it] - inkView.doubleTapZoomFactor)
    } ?: 1
    addChoiceRow("双击缩放倍率", arrayOf("1.8×", "2.2×", "3.0×"), currentZoomIdx) {
      inkView.doubleTapZoomFactor = zoomValues[it]
    }

    val stylusBtnValues = arrayOf(
      InkCanvasView.StylusButtonAction.ERASER,
      InkCanvasView.StylusButtonAction.HIGHLIGHTER,
      InkCanvasView.StylusButtonAction.PAN,
      InkCanvasView.StylusButtonAction.TOGGLE_ERASER,
    )
    addChoiceRow(
      "触控笔侧键 / 笔杆双击动作",
      arrayOf("临时橡皮", "荧光笔", "平移画布", "切换橡皮"),
      stylusBtnValues.indexOf(inkView.stylusButtonAction).coerceAtLeast(0),
    ) { inkView.stylusButtonAction = stylusBtnValues[it] }

    // --- Stylus barrel double-tap calibration ---
    container.addView(
      TextView(this).apply {
        text = "触控笔笔杆双击校准"
        textSize = 12f
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(Color.parseColor("#64748B"))
        setPadding(0, dp(14), 0, dp(6))
      },
    )
    val bindingLabel = TextView(this).apply {
      text = stylusBindingSummary()
      textSize = 12f
      setTextColor(Color.parseColor("#334155"))
      setPadding(0, dp(2), 0, dp(8))
    }
    stylusBindingLabel = bindingLabel
    container.addView(bindingLabel)

    val calRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
    }
    val captureBtn = TextView(this).apply {
      text = "捕获笔杆双击按键"
      textSize = 11.5f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setTextColor(Color.WHITE)
      background = pillBg(Color.parseColor("#142238"), Color.TRANSPARENT)
      setPadding(dp(4), dp(8), dp(4), dp(8))
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 2f)
      setOnClickListener { startStylusKeyCapture(bindingLabel) }
    }
    val resetBtn = TextView(this).apply {
      text = "重置"
      textSize = 11.5f
      gravity = Gravity.CENTER
      setTextColor(Color.parseColor("#334155"))
      background = pillBg(Color.parseColor("#F1EDE4"), Color.TRANSPARENT)
      setPadding(dp(4), dp(8), dp(4), dp(8))
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
        marginStart = dp(5)
      }
      setOnClickListener {
        stylusPrefs().edit()
          .remove(KEY_CUSTOM_STYLUS_KEYCODE)
          .remove(KEY_CUSTOM_STYLUS_SCANCODE)
          .apply()
        bindingLabel.text = stylusBindingSummary()
        Toast.makeText(this@NativeInkActivity, "已重置为默认自动识别", Toast.LENGTH_SHORT).show()
      }
    }
    calRow.addView(captureBtn)
    calRow.addView(resetBtn)
    container.addView(calRow)

    addChoiceRow(
      "触控笔悬浮笔尖预览",
      arrayOf("开启", "关闭"),
      if (inkView.hoverCursorEnabled) 0 else 1,
    ) { inkView.hoverCursorEnabled = it == 0 }

    val fitValues = floatArrayOf(0.88f, 1.0f)
    addChoiceRow(
      "PDF 默认宽度适配",
      arrayOf("88% 留白", "100% 铺满"),
      if (inkView.pdfFitMarginRatio >= 0.95f) 1 else 0,
    ) { inkView.pdfFitMarginRatio = fitValues[it] }

    val scrollView = ScrollView(this).apply {
      addView(container)
    }

    AlertDialog.Builder(this)
      .setTitle("画布与手写笔设置")
      .setView(scrollView)
      .setPositiveButton("完成", null)
      .show()
  }

  /**
   * Region crop result chooser: hand the already-captured bitmap (UI thread) to either
   * the Harness queue or a local excerpt clip note. The bitmap MUST be recycled on every
   * path: cancel/back recycles here, harness hand-off recycles on cancel or inside
   * saveBitmapPng on the worker thread, clip-note path always saves on a worker thread.
   */
  private fun showCropResultDialog(bmp: Bitmap) {
    var consumed = false
    AlertDialog.Builder(this)
      .setTitle("区域截图（第 $currentPage 页）")
      .setItems(
        arrayOf(
          "交给 Harness 解题",
          "截图记笔记（存为摘录）",
          "收入错题本（联动 FSRS 重刷）",
        ),
      ) { _, which ->
        consumed = true
        when (which) {
          0 -> showHarnessDialog(cropBitmap = bmp)
          1 -> saveRegionClipNote(bmp)
          else -> showMistakeReasonDialog(bmp)
        }
      }
      .setNegativeButton("取消") { _, _ ->
        if (!consumed) recycleBitmapQuietly(bmp)
      }
      .setOnCancelListener {
        if (!consumed) recycleBitmapQuietly(bmp)
      }
      .show()
  }

  /** Lightweight mistake-reason picker before saving a region clip as a mistake note. */
  private fun showMistakeReasonDialog(bmp: Bitmap) {
    val reasons = arrayOf("概念不清", "计算失误", "审题偏差", "记忆遗忘", "方法不会", "暂不选")
    var handled = false
    AlertDialog.Builder(this)
      .setTitle("选择错因（联动 FSRS 重刷）")
      .setItems(reasons) { _, which ->
        handled = true
        val reason = if (which == reasons.size - 1) "" else reasons[which]
        saveRegionClipNote(bmp, asMistake = true, mistakeReason = reason)
      }
      .setNegativeButton("取消") { _, _ ->
        if (!handled) recycleBitmapQuietly(bmp)
      }
      .setOnCancelListener {
        if (!handled) recycleBitmapQuietly(bmp)
      }
      .show()
  }

  /** Saves the cropped region as a local excerpt clip (or a structured mistake note) and queues it for the main UI. */
  private fun saveRegionClipNote(
    bmp: Bitmap,
    asMistake: Boolean = false,
    mistakeReason: String = "",
  ) {
    val docId = intent.getStringExtra(EXTRA_DOC_ID) ?: ""
    val docTitle = intent.getStringExtra(EXTRA_TITLE) ?: "手写演算本"
    val page = currentPage
    Toast.makeText(
      this,
      if (asMistake) "正在保存错题截图…" else "正在保存截图摘录…",
      Toast.LENGTH_SHORT,
    ).show()
    Thread {
      val clipsDir = File(filesDir.parentFile ?: filesDir, "clips").apply { mkdirs() }
      val capFile = File(clipsDir, "clip-region-${System.currentTimeMillis()}.png")
      val ok = inkView.saveBitmapPng(bmp, capFile)
      if (!ok) {
        runOnUiThread {
          Toast.makeText(this, "截图保存失败，请稍后重试", Toast.LENGTH_LONG).show()
        }
        return@Thread
      }
      val payload = JSONObject().apply {
        put(
          "title",
          if (asMistake) "$docTitle · 第 $page 页错题截图" else "$docTitle · 第 $page 页截图",
        )
        put("sourceDocId", if (docId.isNotBlank() && docId != "default") docId else JSONObject.NULL)
        put("sourcePage", page)
        put("fileName", capFile.name)
        put("capturePath", capFile.absolutePath)
        if (asMistake) {
          put("asMistake", true)
          put("mistakeReason", mistakeReason)
        }
      }
      getSharedPreferences(PREFS_HARNESS_BRIDGE, MODE_PRIVATE)
        .edit()
        .putString("pending_clip_note_json", payload.toString())
        .apply()
      runOnUiThread {
        Toast.makeText(
          this,
          if (asMistake) {
            "截图已保存为错题，回到主界面后自动收入错题本"
          } else {
            "截图已保存为摘录，回到主界面后自动加入笔记"
          },
          Toast.LENGTH_LONG,
        ).show()
        finish()
      }
    }.start()
  }

  private fun recycleBitmapQuietly(bmp: Bitmap?) {
    try {
      if (bmp != null && !bmp.isRecycled) bmp.recycle()
    } catch (_: Exception) {
    }
  }

  private fun showHarnessDialog(cropBitmap: Bitmap? = null) {
    val docId = intent.getStringExtra(EXTRA_DOC_ID) ?: ""
    val docTitle = intent.getStringExtra(EXTRA_TITLE) ?: "手写演算本"
    val isRegion = cropBitmap != null
    var bitmapHandedOff = false
    val input = EditText(this).apply {
      setText(
        if (isRegion) {
          "请阅读框选的题目截图（含手写批注），写出分步推导解答并保存为笔记，同时补充相关闪卡。"
        } else {
          "请阅读本页题目截图（含手写批注），写出分步推导解答并保存为笔记，同时补充相关闪卡。"
        },
      )
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
      minLines = 2
      setPadding(dp(16), dp(10), dp(16), dp(10))
    }

    val workerLabels = arrayOf(
      "任意 Harness",
      "workbuddy",
      "claude-code",
      "gemini-cli",
      "codex",
      "cursor",
    )
    val workerValues = arrayOf(
      "",
      "workbuddy",
      "claude-code",
      "gemini-cli",
      "codex",
      "cursor",
    )
    val workerSpinner = Spinner(this).apply {
      adapter = ArrayAdapter(
        this@NativeInkActivity,
        android.R.layout.simple_spinner_item,
        workerLabels,
      ).apply {
        setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
      }
      setSelection(0)
    }
    val content = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(16), dp(8), dp(16), dp(4))
      addView(input)
      addView(
        TextView(this@NativeInkActivity).apply {
          text = "目标 Harness（可选）"
          textSize = 12f
          typeface = Typeface.DEFAULT_BOLD
          setTextColor(Color.parseColor("#64748B"))
          setPadding(0, dp(10), 0, dp(4))
        },
      )
      addView(workerSpinner)
    }

    AlertDialog.Builder(this)
      .setTitle(if (isRegion) "区域截图 → Harness（第 $currentPage 页）" else "交给 Harness 整理第 $currentPage 页")
      .setMessage(
        if (isRegion) {
          "会把刚才框选的题目区域（含手写笔迹）截图放入待整理队列，自动同步给电脑上的 Harness 处理。"
        } else {
          "会把当前页 PDF 与手写笔迹合成截图并放入待整理队列，自动同步给电脑上的 Harness 处理。"
        },
      )
      .setView(content)
      .setNegativeButton("取消") { _, _ ->
        if (cropBitmap != null && !bitmapHandedOff) recycleBitmapQuietly(cropBitmap)
      }
      .setOnCancelListener {
        if (cropBitmap != null && !bitmapHandedOff) recycleBitmapQuietly(cropBitmap)
      }
      .setPositiveButton("发送到队列") { _, _ ->
        val extra = input.text.toString().trim()
        val worker = workerValues.getOrElse(workerSpinner.selectedItemPosition) { "" }
        val bmp = cropBitmap
        val page = currentPage
        bitmapHandedOff = bmp != null
        Toast.makeText(
          this,
          if (bmp != null) "正在保存区域截图…" else "正在生成整页截图…",
          Toast.LENGTH_SHORT,
        ).show()
        Thread {
          val clipsDir = File(filesDir.parentFile ?: filesDir, "clips").apply { mkdirs() }
          val prefix = if (bmp != null) "clip-region-" else "clip-page-"
          val capFile = File(clipsDir, "$prefix${System.currentTimeMillis()}.png")
          val ok = if (bmp != null) {
            // Background-thread-safe PNG encode; recycles bmp when done.
            inkView.saveBitmapPng(bmp, capFile)
          } else {
            inkView.snapshotPagePng(capFile)
          }
          if (!ok) {
            runOnUiThread {
              Toast.makeText(this, "页面截图生成失败，请稍后重试", Toast.LENGTH_LONG).show()
            }
            return@Thread
          }
          val payload = JSONObject().apply {
            put("title", "$docTitle · 第 $page 页")
            put("questionMd", if (extra.isNotBlank()) extra else "请解答本页题目并写回笔记与闪卡。")
            put("sourceDocId", if (docId.isNotBlank() && docId != "default") docId else JSONObject.NULL)
            put("sourcePage", page)
            put("capturePath", capFile.absolutePath)
            put("targetWorker", worker)
          }
          getSharedPreferences(PREFS_HARNESS_BRIDGE, MODE_PRIVATE)
            .edit()
            .putString("pending_task_json", payload.toString())
            .apply()
          runOnUiThread {
            Toast.makeText(this, "截图已生成，回到主界面后自动送入 Harness 队列", Toast.LENGTH_LONG).show()
            finish()
          }
        }.start()
      }
      .show()
  }

  private fun iconTextBtn(label: String, desc: String, onClick: () -> Unit): TextView =
    TextView(this).apply {
      text = label
      contentDescription = desc
      textSize = if (label.length == 1) 18f else 11f
      typeface = Typeface.DEFAULT_BOLD
      setTextColor(Color.parseColor("#334155"))
      gravity = Gravity.CENTER
      setPadding(dp(8), dp(4), dp(8), dp(4))
      setOnClickListener { onClick() }
    }

  private fun smallNavBtn(label: String, onClick: () -> Unit): TextView =
    TextView(this).apply {
      text = label
      textSize = 18f
      setTextColor(Color.parseColor("#334155"))
      gravity = Gravity.CENTER
      layoutParams = LinearLayout.LayoutParams(dp(28), dp(28))
      setOnClickListener { onClick() }
    }

  private fun pillBg(fill: Int, stroke: Int): GradientDrawable =
    GradientDrawable().apply {
      cornerRadius = dp(8).toFloat()
      setColor(fill)
      if (stroke != Color.TRANSPARENT) setStroke(1, stroke)
    }

  private fun hairline(): View =
    View(this).apply {
      setBackgroundColor(Color.parseColor("#18142238"))
      layoutParams = LinearLayout.LayoutParams(dp(24), 1).apply {
        topMargin = dp(6)
        bottomMargin = dp(10)
      }
    }

  private fun spacer(widthPx: Int): View =
    View(this).apply { layoutParams = LinearLayout.LayoutParams(widthPx, 1) }

  private fun dp(value: Float): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, resources.displayMetrics).toInt()

  private fun dp(value: Int): Int = dp(value.toFloat())
}

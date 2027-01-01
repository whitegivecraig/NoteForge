package com.noteforge.zhishu

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.InputDevice
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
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
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.math.max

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
    /** v2.5 原生划词：高亮 / 摘录 / 收错题 / 问 AI 的动作载荷，MainActivity 回传前端走单写入口。 */
    const val KEY_PENDING_READER_ACTION = "pending_reader_action_json"
    /**
     * v2.4.x：APK 划词 WebView 的左侧笔栏（与原生手写页同一套 UI）点击笔 / 线宽 / 颜色后，
     * MainActivity.openInkWithPdfAtPagePreset 写入的一次性预置；onCreate / onNewIntent / onResume 消费后立即删除。
     */
    const val KEY_PENDING_TOOL = "pending_ink_tool"
    const val KEY_PENDING_COLOR = "pending_ink_color"
    const val KEY_PENDING_WIDTH = "pending_ink_width"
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
  /** 划词页笔栏预设落到原生手写页：只覆盖传入的非空项（工具 / 颜色 / 线宽），其余保持当前选择。 */
  private var applyRailSelectionFn: ((InkCanvasView.Tool?, Int?, Float?) -> Unit)? = null
  private var currentPage = 1
  private var totalPages = 0
  private var docId: String = "default"
  private var docTitle: String = "手写演算本"
  private var pdfPath: String? = null
  private var railUndoBtn: TextView? = null
  private var railRedoBtn: TextView? = null
  private var railClearBtn: TextView? = null
  // v2.4.x 笔盒：左栏当前选中的工具 / 颜色 / 线宽（跨文档记住上次用笔，笔盒选中与高亮都读这里）。
  private var railTool: InkCanvasView.Tool = InkCanvasView.Tool.PEN
  private var railColor: Int = Color.parseColor("#142238")
  private var railWidth: Float = 4f
  private var railRefresh: (() -> Unit)? = null

  private class ToolRailButton(
    val tool: InkCanvasView.Tool,
    val root: LinearLayout,
    val icon: ImageView,
    val label: TextView,
  )
  /** v2.5 原生划词：左侧「划词」按钮（模式高亮）与底部悬浮操作条。 */
  private var selectRailBtn: TextView? = null
  private var selectBarView: LinearLayout? = null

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
  // 与 WebView 阅读器左侧笔栏（线宽 2 / 4 / 8）及划词页笔栏预置对齐。
  private val penWidths = listOf(2f, 4f, 8f)

  override fun onCreate(savedInstanceState: Bundle?) {
    val paperColor = Color.parseColor("#F4F0E8")
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.light(paperColor, paperColor),
      navigationBarStyle = SystemBarStyle.light(paperColor, paperColor),
    )
    super.onCreate(savedInstanceState)

    // Android 14+ 打开本页不播默认转场动画：从 WebView 划词页切回原生手写时无跳闪。
    // （API 34 的 overrideActivityTransition 需在栈顶的 Activity 自己声明才会生效。）
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      overrideActivityTransition(OVERRIDE_TRANSITION_OPEN, 0, 0)
    }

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

    // v2.4.x：顶栏不再显示缩放百分比与页码胶囊；页码与书签统一收进左下角折叠控件。
    var refreshPageControls: (() -> Unit)? = null
    inkView = InkCanvasView(
      context = this,
      docId = docId,
      pageNumber = currentPage,
      pdfPath = pdfPath,
      onScaleChanged = { /* 缩放百分比不再显示 */ },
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
        val prevPage = currentPage
        currentPage = curPage
        totalPages = count
        if (curPage != prevPage) saveNativeReadingPage(curPage)
        refreshPageControls?.invoke()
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

    // ---- v2.5 原生划词：文字层状态与选区回调 ----
    inkView.onSelectModeChanged = { active ->
      refreshSelectRailButton()
      val bar = selectBarView
      if (bar != null) {
        bar.visibility = if (active && inkView.hasTextSelection()) View.VISIBLE else View.GONE
      }
      if (active) {
        Toast.makeText(
          this,
          "划词模式：点按选词、拖动选句；点左侧「划词」或任一画笔退出",
          Toast.LENGTH_SHORT,
        ).show()
      }
    }
    inkView.onTextSelectionChanged = { hasSelection ->
      selectBarView?.visibility = if (hasSelection) View.VISIBLE else View.GONE
    }
    inkView.onTextLayerState = { page, hasText ->
      if (inkView.selectMode && !hasText) {
        Toast.makeText(this, "第 $page 页没有可选文字（扫描件请用「框选截图」）", Toast.LENGTH_LONG).show()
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

    // ---- v2.4.x：左下角「页码 · 书签」折叠控件（与 APK 划词 WebView 阅读器同款）----
    // 平时折叠为一个胶囊按钮贴在画布左下角，点击才展开页码跳转与书签入口。
    var trayOpen = false
    var bookmarks: MutableList<Int> = loadNativeBookmarks()

    val trayToggle = TextView(this).apply {
      textSize = 12f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setPadding(dp(14), 0, dp(14), 0)
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(40))
      elevation = dp(4).toFloat()
    }

    val pagerRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      background = pillBg(Color.WHITE, Color.parseColor("#1A142238"))
      setPadding(dp(2), dp(1), dp(2), dp(1))
    }
    val prevPageBtn = smallNavBtn("‹") {}
    prevPageBtn.contentDescription = "上一页"
    val pageInput = EditText(this).apply {
      inputType = InputType.TYPE_CLASS_NUMBER
      textSize = 12f
      typeface = Typeface.MONOSPACE
      setTextColor(Color.parseColor("#334155"))
      gravity = Gravity.CENTER
      background = null
      setPadding(0, 0, 0, 0)
      layoutParams = LinearLayout.LayoutParams(dp(40), dp(26))
      isSingleLine = true
      imeOptions = EditorInfo.IME_ACTION_DONE
      setSelectAllOnFocus(true)
    }
    val totalPagesLabel = TextView(this).apply {
      textSize = 12f
      typeface = Typeface.DEFAULT_BOLD
      setTextColor(Color.parseColor("#334155"))
      setPadding(dp(2), 0, dp(2), 0)
    }
    val nextPageBtn = smallNavBtn("›") {}
    nextPageBtn.contentDescription = "下一页"
    pagerRow.addView(prevPageBtn)
    pagerRow.addView(pageInput)
    pagerRow.addView(totalPagesLabel)
    pagerRow.addView(nextPageBtn)

    val bookmarkBtn = TextView(this).apply {
      textSize = 12f
      typeface = Typeface.DEFAULT_BOLD
      setTextColor(Color.parseColor("#334155"))
      gravity = Gravity.CENTER
      background = pillBg(Color.WHITE, Color.parseColor("#1A142238"))
    }

    val trayPanel = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      visibility = View.GONE
      background = GradientDrawable().apply {
        cornerRadius = dp(12).toFloat()
        setColor(Color.parseColor("#FAF7F0"))
        setStroke(1, Color.parseColor("#1A142238"))
      }
      setPadding(dp(8), dp(8), dp(8), dp(8))
      elevation = dp(4).toFloat()
    }
    trayPanel.addView(
      pagerRow,
      LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(32)).apply { bottomMargin = dp(6) },
    )
    trayPanel.addView(
      bookmarkBtn,
      LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(32)),
    )

    val trayColumn = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.START
    }
    trayColumn.addView(
      trayPanel,
      LinearLayout.LayoutParams(dp(164), ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) },
    )
    trayColumn.addView(trayToggle)
    canvasHolder.addView(
      trayColumn,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.BOTTOM or Gravity.START,
      ).apply {
        leftMargin = dp(8)
        bottomMargin = dp(12)
      },
    )

    // ---- v2.5 原生划词：选中文字后的悬浮操作条（高亮 / 摘录 / 收错题 / 问 AI / 复制 / 取消）----
    val selectBar = buildSelectActionBar()
    selectBar.visibility = View.GONE
    selectBarView = selectBar
    canvasHolder.addView(
      selectBar,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL,
      ).apply { bottomMargin = dp(16) },
    )

    fun jumpToPage(target: Int) {
      val maxPage = if (totalPages > 0) totalPages else max(1, target)
      val page = target.coerceIn(1, maxPage)
      currentPage = page
      inkView.switchPage(page)
      saveNativeReadingPage(page)
      refreshPageControls?.invoke()
    }

    fun refreshBookmarkBtn() {
      bookmarkBtn.text = if (bookmarks.isNotEmpty()) "书签 ${bookmarks.size}" else "书签"
    }

    fun refreshTrayToggle() {
      if (trayOpen) {
        trayToggle.text = "页码 · 书签 ▾"
        trayToggle.setTextColor(Color.WHITE)
        trayToggle.background = capsuleBg(Color.parseColor("#142238"), Color.TRANSPARENT)
      } else {
        trayToggle.text = "页码 · 书签 ▴"
        trayToggle.setTextColor(Color.parseColor("#334155"))
        trayToggle.background = capsuleBg(Color.parseColor("#F7FFFFFF"), Color.parseColor("#1F142238"))
      }
    }

    var applyingPageInput = false
    fun applyPageInput() {
      if (applyingPageInput) return
      applyingPageInput = true
      try {
        val raw = pageInput.text.toString().trim().toIntOrNull()
        if (raw == null) {
          pageInput.setText(currentPage.toString())
          return
        }
        val target = if (totalPages > 0) raw.coerceIn(1, totalPages) else max(1, raw)
        pageInput.setText(target.toString())
        if (target != currentPage) jumpToPage(target)
        pageInput.clearFocus()
        try {
          val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
          imm.hideSoftInputFromWindow(pageInput.windowToken, 0)
        } catch (_: Exception) {
        }
      } finally {
        applyingPageInput = false
      }
    }

    fun setTrayOpen(open: Boolean) {
      trayOpen = open
      trayPanel.visibility = if (open) View.VISIBLE else View.GONE
      refreshTrayToggle()
      if (!open) pageInput.clearFocus()
    }

    fun refreshPageState() {
      val total = totalPages
      pagerRow.visibility = if (total > 1) View.VISIBLE else View.GONE
      totalPagesLabel.text = "/ $total"
      pageInput.setText(currentPage.toString())
      val hasPrev = currentPage > 1
      prevPageBtn.isEnabled = hasPrev
      prevPageBtn.alpha = if (hasPrev) 1f else 0.35f
      val hasNext = total > 0 && currentPage < total
      nextPageBtn.isEnabled = hasNext
      nextPageBtn.alpha = if (hasNext) 1f else 0.35f
    }

    fun showBookmarksDialog() {
      var dialog: AlertDialog? = null
      val content = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(20), dp(8), dp(20), dp(4))
      }
      val toggleBtn = TextView(this).apply {
        textSize = 12.5f
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        setTextColor(Color.WHITE)
        background = pillBg(Color.parseColor("#142238"), Color.TRANSPARENT)
        setPadding(dp(8), dp(9), dp(8), dp(9))
      }
      val hint = TextView(this).apply {
        textSize = 12f
        setTextColor(Color.parseColor("#64748B"))
        setPadding(0, dp(10), 0, dp(6))
      }
      val rowsBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }

      fun jumpFromDialog(page: Int) {
        dialog?.dismiss()
        setTrayOpen(false)
        jumpToPage(page)
      }

      fun render() {
        val cur = currentPage
        val hasCur = bookmarks.contains(cur)
        toggleBtn.text = if (hasCur) "移除第 $cur 页书签" else "给第 $cur 页加书签"
        rowsBox.removeAllViews()
        if (bookmarks.isEmpty()) {
          hint.text = "还没有书签"
        } else {
          hint.text = "点页码跳转"
          for (p in bookmarks.toList()) {
            val row = LinearLayout(this).apply {
              orientation = LinearLayout.HORIZONTAL
              gravity = Gravity.CENTER_VERTICAL
              layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
              ).apply { bottomMargin = dp(6) }
            }
            val pageView = TextView(this).apply {
              text = "第 $p 页"
              textSize = 12.5f
              typeface = Typeface.DEFAULT_BOLD
              setTextColor(Color.parseColor("#334155"))
              gravity = Gravity.CENTER
              background = pillBg(Color.WHITE, Color.parseColor("#1A142238"))
              setPadding(dp(8), dp(8), dp(8), dp(8))
              layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
              setOnClickListener { jumpFromDialog(p) }
            }
            val removeView = TextView(this).apply {
              text = "移除"
              textSize = 12f
              setTextColor(Color.parseColor("#A8422D"))
              gravity = Gravity.CENTER
              setPadding(dp(10), dp(8), dp(10), dp(8))
              setOnClickListener {
                bookmarks.remove(p)
                saveNativeBookmarks(bookmarks)
                refreshBookmarkBtn()
                render()
              }
            }
            row.addView(pageView)
            row.addView(removeView)
            rowsBox.addView(row)
          }
        }
      }

      toggleBtn.setOnClickListener {
        val cur = currentPage
        if (bookmarks.contains(cur)) {
          bookmarks.remove(cur)
        } else {
          bookmarks.add(cur)
          bookmarks.sort()
        }
        saveNativeBookmarks(bookmarks)
        refreshBookmarkBtn()
        render()
      }
      content.addView(toggleBtn)
      content.addView(hint)
      content.addView(
        ScrollView(this).apply {
          addView(
            rowsBox,
            FrameLayout.LayoutParams(
              ViewGroup.LayoutParams.MATCH_PARENT,
              ViewGroup.LayoutParams.WRAP_CONTENT,
            ),
          )
        },
      )
      render()
      dialog = AlertDialog.Builder(this)
        .setTitle("书签")
        .setView(content)
        .setNegativeButton("关闭", null)
        .show()
    }

    trayToggle.setOnClickListener { setTrayOpen(!trayOpen) }
    prevPageBtn.setOnClickListener { jumpToPage(currentPage - 1) }
    nextPageBtn.setOnClickListener { jumpToPage(currentPage + 1) }
    pageInput.setOnEditorActionListener { _, actionId, _ ->
      if (actionId == EditorInfo.IME_ACTION_DONE) {
        applyPageInput()
        true
      } else {
        false
      }
    }
    pageInput.setOnFocusChangeListener { _, hasFocus -> if (!hasFocus) applyPageInput() }
    bookmarkBtn.setOnClickListener {
      setTrayOpen(false)
      showBookmarksDialog()
    }

    refreshBookmarkBtn()
    refreshTrayToggle()
    refreshPageControls = { refreshPageState() }
    refreshPageState()

    body.addView(rail)
    body.addView(railDivider)
    body.addView(canvasHolder)

    root.addView(topBar)
    root.addView(divider)
    root.addView(body)
    setContentView(root)
    // v2.4.x：从划词页左侧笔栏点笔 / 线宽 / 颜色回跳时，应用一次性预置（普通进入时为空，无副作用）。
    consumePendingInkPreset()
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

  override fun onResume() {
    super.onResume()
    // 保活实例被 REORDER_TO_FRONT 拉回时 onNewIntent / onResume 均可能先到，消费一次即删，重复调用无副作用。
    consumePendingInkPreset()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    val newDocId = intent.getStringExtra(EXTRA_DOC_ID) ?: ""
    val newPdfPath = intent.getStringExtra(EXTRA_PDF_PATH)?.takeIf { it.isNotBlank() }
    val requestedPage = max(1, intent.getIntExtra(EXTRA_PAGE, currentPage))

    // 同一文档保活命中：不重建视图树、不重新打开 PdfRenderer，仅按强制落页契约切页并刷新划词高亮。
    if (newDocId == docId && newPdfPath == pdfPath && ::inkView.isInitialized) {
      val prefs = getSharedPreferences(PREFS_INK, MODE_PRIVATE)
      val forceDoc = prefs.getString(InkCanvasView.KEY_PENDING_FORCE_PAGE_DOC, null)
      val forceNum = prefs.getInt(InkCanvasView.KEY_PENDING_FORCE_PAGE_NUM, 0)
      if (forceDoc == docId && forceNum > 0) {
        prefs.edit()
          .remove(InkCanvasView.KEY_PENDING_FORCE_PAGE_DOC)
          .remove(InkCanvasView.KEY_PENDING_FORCE_PAGE_NUM)
          .apply()
        inkView.switchPage(forceNum)
      } else if (requestedPage != currentPage && intent.hasExtra(EXTRA_PAGE)) {
        // 仅在有显式页码且不同于当前页时同步
        inkView.switchPage(requestedPage)
      }
      inkView.reloadDesktopAnnotations()
      // 划词页左侧笔栏带预置回跳（笔 / 线宽 / 颜色）：先同步原生页选中态与实际画笔。
      consumePendingInkPreset()
      return
    }

    // 切换了另一本不同文档：安全销毁当前实例并按新文档重新启动。
    val reopen = Intent(intent).apply {
      flags = flags and Intent.FLAG_ACTIVITY_REORDER_TO_FRONT.inv()
    }
    finish()
    startActivity(reopen)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      overrideActivityTransition(OVERRIDE_TRANSITION_OPEN, 0, 0)
    } else {
      @Suppress("DEPRECATION")
      overridePendingTransition(0, 0)
    }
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
   * 「划词」→ 钢笔 / 荧光笔 / 橡皮擦（AI 图标 + 释义文字）→ 笔盒 → 线宽 → 颜色 → 撤销 / 重做 / 清空。
   * 外面包一层 ScrollView：手机横屏等短屏也能上下滑动点到全部控件。
   */
  private fun buildToolRail(): ScrollView {
    val prefs = getSharedPreferences(PREFS_INK, MODE_PRIVATE)
    // v2.4.x 笔盒：恢复上次用笔（跨文档共享）；首次进入为 钢笔 / 墨黑 / 4。
    val lastPen = InkPenBox.loadLast(prefs)
    railTool = lastPen?.tool ?: InkCanvasView.Tool.PEN
    railColor = lastPen?.let { InkPenBox.hexToColor(it.color) } ?: penColors[0]
    railWidth = lastPen?.width ?: penWidths[1]
    if (railTool != InkCanvasView.Tool.PEN) {
      inkView.setTool(railTool)
    }
    inkView.setColor(railColor)
    inkView.setStrokeWidth(railWidth)

    val toolViews = mutableListOf<ToolRailButton>()
    val widthViews = mutableListOf<Pair<Float, View>>()
    val colorViews = mutableListOf<Pair<Int, View>>()

    fun refreshRail() {
      for (item in toolViews) {
        val active = item.tool == railTool
        item.root.background = if (active) {
          pillBg(Color.parseColor("#142238"), Color.TRANSPARENT)
        } else {
          null
        }
        if (active) {
          item.icon.setColorFilter(Color.WHITE)
        } else {
          item.icon.clearColorFilter()
        }
        item.label.setTextColor(if (active) Color.WHITE else Color.parseColor("#64748B"))
      }
      for ((w, view) in widthViews) {
        val active = kotlin.math.abs(w - railWidth) < 0.01f
        view.background = if (active) {
          pillBg(Color.WHITE, Color.parseColor("#33142238"))
        } else {
          null
        }
      }
      for ((c, view) in colorViews) {
        val active = c == railColor
        view.background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(c)
          setStroke(if (active) dp(3) else dp(1), if (active) Color.parseColor("#142238") else Color.parseColor("#22000000"))
        }
      }
    }
    railRefresh = { refreshRail() }

    refreshRailFn = { tool ->
      railTool = tool
      persistRailSelection()
      refreshRail()
    }

    // v2.4.x：划词 WebView 左侧笔栏与原生页同一套 UI；点笔 / 笔盒里的笔 / 线宽 / 颜色时经 bridge 带预置回跳，
    // 这里按预置同步原生页的选中态与实际画笔（只应用非空项，保持其余选择不变）。
    applyRailSelectionFn = { tool, color, width ->
      if (tool != null && tool != railTool) {
        railTool = tool
        inkView.setTool(tool)
      }
      if (color != null) {
        railColor = color
        inkView.setColor(color)
      }
      if (width != null) {
        val normalized = InkPenBox.normalizeWidth(width)
        if (normalized != null) {
          railWidth = normalized
          inkView.setStrokeWidth(normalized)
        }
      }
      persistRailSelection()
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

      // v2.5 原生划词：在页内切换划词模式（不再跳 WebView 阅读器），可选字高亮 / 摘录 / 收错题 / 问 AI / 复制。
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
          setOnClickListener { toggleSelectMode() }
        }
        selectRailBtn = selectBtn
        addView(selectBtn)
        addView(hairline())
      }

      // v2.4.x：用 AI 生成的线稿图标 + 小字释义替换原来简陋的「笔 / 荧 / 擦」单字按钮。
      val tools = listOf(
        Triple(InkCanvasView.Tool.PEN, "钢笔", R.drawable.ic_penbox_pen),
        Triple(InkCanvasView.Tool.HIGHLIGHTER, "荧光笔", R.drawable.ic_penbox_highlighter),
        Triple(InkCanvasView.Tool.ERASER, "橡皮擦", R.drawable.ic_penbox_eraser),
      )
      for ((tool, label, iconRes) in tools) {
        val icon = ImageView(context).apply {
          setImageResource(iconRes)
          scaleType = ImageView.ScaleType.FIT_CENTER
          layoutParams = LinearLayout.LayoutParams(dp(22), dp(22))
          importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val labelView = TextView(context).apply {
          text = label
          textSize = 9f
          typeface = Typeface.DEFAULT_BOLD
          gravity = Gravity.CENTER
          includeFontPadding = false
          setTextColor(Color.parseColor("#64748B"))
          importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val btn = LinearLayout(context).apply {
          orientation = LinearLayout.VERTICAL
          gravity = Gravity.CENTER
          contentDescription = label
          isClickable = true
          isFocusable = true
          layoutParams = LinearLayout.LayoutParams(dp(40), dp(44)).apply {
            bottomMargin = dp(5)
          }
          addView(icon)
          addView(labelView)
          setOnClickListener {
            railTool = tool
            inkView.setTool(tool)
            persistRailSelection()
            refreshRail()
          }
        }
        toolViews.add(ToolRailButton(tool, btn, icon, labelView))
        addView(btn)
      }

      // 笔盒入口：打开的文具盒图标 + 「笔盒」小字，点开可选用 / 自定义收藏笔。
      run {
        val boxIcon = ImageView(context).apply {
          setImageResource(R.drawable.ic_penbox_box)
          scaleType = ImageView.ScaleType.FIT_CENTER
          layoutParams = LinearLayout.LayoutParams(dp(22), dp(22))
          importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val boxLabel = TextView(context).apply {
          text = "笔盒"
          textSize = 9f
          typeface = Typeface.DEFAULT_BOLD
          gravity = Gravity.CENTER
          includeFontPadding = false
          setTextColor(Color.parseColor("#64748B"))
          importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val boxBtn = LinearLayout(context).apply {
          orientation = LinearLayout.VERTICAL
          gravity = Gravity.CENTER
          contentDescription = "笔盒"
          isClickable = true
          isFocusable = true
          layoutParams = LinearLayout.LayoutParams(dp(40), dp(44)).apply {
            bottomMargin = dp(5)
          }
          addView(boxIcon)
          addView(boxLabel)
          setOnClickListener { showPenBoxDialog() }
        }
        addView(boxBtn)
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
            railWidth = w
            inkView.setStrokeWidth(w)
            persistRailSelection()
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
            railColor = c
            inkView.setColor(c)
            persistRailSelection()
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

  /** v2.4.x 笔盒：把当前选中的工具 / 颜色 / 线宽记为上次用笔（跨文档共享）。 */
  private fun persistRailSelection() {
    InkPenBox.saveLast(getSharedPreferences(PREFS_INK, MODE_PRIVATE), railTool, railColor, railWidth)
  }

  private fun widthLabel(w: Float): String =
    if (kotlin.math.abs(w - kotlin.math.round(w)) < 0.05f) w.toInt().toString() else w.toString()

  /** 选用一支笔盒里的笔：同步画笔与左栏高亮，并记住为上次用笔。 */
  private fun applyInkPen(pen: InkPen) {
    val color = InkPenBox.hexToColor(pen.color) ?: railColor
    railTool = pen.tool
    railColor = color
    railWidth = pen.width
    inkView.setTool(pen.tool)
    inkView.setColor(color)
    inkView.setStrokeWidth(pen.width)
    persistRailSelection()
    railRefresh?.invoke()
    Toast.makeText(this, "已选用「${pen.name}」", Toast.LENGTH_SHORT).show()
  }

  /** 笔盒内的一支笔的笔迹预览（按工具 / 颜色 / 线宽画一条居中的短横线）。 */
  private fun penPreviewView(pen: InkPen): FrameLayout {
    val color = InkPenBox.hexToColor(pen.color) ?: Color.parseColor("#142238")
    val strokeDp = when (pen.tool) {
      InkCanvasView.Tool.HIGHLIGHTER -> (pen.width * 1.6f).coerceIn(3f, 15f)
      InkCanvasView.Tool.ERASER -> 3f
      else -> (pen.width * 1.2f).coerceIn(1.5f, 12f)
    }
    val thickness = dp(strokeDp)
    val lineColor = when (pen.tool) {
      InkCanvasView.Tool.HIGHLIGHTER -> Color.argb(150, Color.red(color), Color.green(color), Color.blue(color))
      InkCanvasView.Tool.ERASER -> Color.parseColor("#94A3B8")
      else -> color
    }
    return FrameLayout(this).apply {
      layoutParams = LinearLayout.LayoutParams(dp(40), dp(22))
      addView(
        View(context).apply {
          layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            thickness,
            Gravity.CENTER,
          ).apply {
            marginStart = dp(3)
            marginEnd = dp(3)
          }
          background = GradientDrawable().apply {
            cornerRadius = thickness / 2f
            setColor(lineColor)
          }
        },
      )
    }
  }

  /** 笔盒面板：列出收藏笔，点选即用；✎ 进入自定义编辑；底部可新建或收藏当前笔。 */
  private fun showPenBoxDialog() {
    val prefs = getSharedPreferences(PREFS_INK, MODE_PRIVATE)
    var dialog: AlertDialog? = null
    var pens: MutableList<InkPen> = InkPenBox.load(prefs)

    val content = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(16), dp(8), dp(16), dp(4))
    }
    val listBox = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(0, dp(2), 0, dp(2))
    }
    val emptyHint = TextView(this).apply {
      text = "笔盒是空的。点下方「＋ 新建笔」或「收藏当前笔」添加常用笔。"
      textSize = 12f
      setTextColor(Color.parseColor("#64748B"))
      setPadding(dp(4), dp(16), dp(4), dp(16))
    }
    val footerHint = TextView(this).apply {
      textSize = 11f
      setTextColor(Color.parseColor("#64748B"))
      setPadding(dp(2), dp(4), dp(2), dp(2))
    }

    val scroll = ScrollView(this).apply {
      isVerticalScrollBarEnabled = false
      layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        if (pens.size > 6) dp(360) else ViewGroup.LayoutParams.WRAP_CONTENT,
      )
      addView(listBox)
    }

    fun render() {
      listBox.removeAllViews()
      if (pens.isEmpty()) {
        listBox.addView(emptyHint)
      }
      val activePen = InkPenBox.findMatching(pens, railTool, railColor, railWidth)
      for (pen in pens) {
        val active = activePen?.id == pen.id
        val row = LinearLayout(this).apply {
          orientation = LinearLayout.HORIZONTAL
          gravity = Gravity.CENTER_VERTICAL
          isClickable = true
          background = if (active) {
            pillBg(Color.WHITE, Color.parseColor("#33142238"))
          } else {
            pillBg(Color.TRANSPARENT, Color.TRANSPARENT)
          }
          setPadding(dp(8), dp(6), dp(2), dp(6))
          layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
          ).apply { bottomMargin = dp(4) }
        }
        row.addView(penPreviewView(pen))
        val textCol = LinearLayout(this).apply {
          orientation = LinearLayout.VERTICAL
          layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginStart = dp(8)
          }
        }
        textCol.addView(
          TextView(this).apply {
            text = pen.name
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#142238"))
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
          },
        )
        textCol.addView(
          TextView(this).apply {
            text = "${pen.toolLabel} · 线宽 ${widthLabel(pen.width)} · ${pen.color}"
            textSize = 10.5f
            setTextColor(Color.parseColor("#64748B"))
            maxLines = 1
          },
        )
        row.addView(textCol)
        if (active) {
          row.addView(
            TextView(this).apply {
              text = "✓"
              textSize = 13f
              typeface = Typeface.DEFAULT_BOLD
              setTextColor(Color.parseColor("#2F4F78"))
              setPadding(dp(4), 0, dp(4), 0)
            },
          )
        }
        val editBtn = TextView(this).apply {
          text = "✎"
          contentDescription = "编辑 ${pen.name}"
          textSize = 16f
          gravity = Gravity.CENTER
          setTextColor(Color.parseColor("#64748B"))
          setPadding(dp(10), dp(6), dp(10), dp(6))
          setOnClickListener {
            dialog?.dismiss()
            showPenEditorDialog(pen) { showPenBoxDialog() }
          }
        }
        row.addView(editBtn)
        row.setOnClickListener {
          applyInkPen(pen)
          dialog?.dismiss()
        }
        listBox.addView(row)
      }
      footerHint.text = if (pens.size >= InkPenBox.MAX_PENS) {
        "笔盒已满（${pens.size}/${InkPenBox.MAX_PENS}），可点 ✎ 删除不用的笔。笔盒跨文档共享，划词页同步读取。"
      } else {
        "点选即用；点 ✎ 可自定义名称 / 工具 / 颜色 / 线宽。笔盒跨文档共享，划词页同步读取。"
      }
    }

    content.addView(scroll)
    val actions = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(0, dp(6), 0, dp(2))
    }
    val newBtn = TextView(this).apply {
      text = "＋ 新建笔"
      textSize = 12.5f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setTextColor(Color.WHITE)
      background = pillBg(Color.parseColor("#142238"), Color.TRANSPARENT)
      layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f).apply { marginEnd = dp(6) }
      setOnClickListener {
        dialog?.dismiss()
        showPenEditorDialog(null) { showPenBoxDialog() }
      }
    }
    val collectBtn = TextView(this).apply {
      text = "收藏当前笔"
      contentDescription = "把当前选中的工具、颜色、线宽收进笔盒"
      textSize = 12.5f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setTextColor(Color.parseColor("#334155"))
      background = pillBg(Color.WHITE, Color.parseColor("#22142238"))
      layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f)
      setOnClickListener {
        pens = InkPenBox.load(prefs)
        if (pens.size >= InkPenBox.MAX_PENS) {
          Toast.makeText(this@NativeInkActivity, "笔盒最多 ${InkPenBox.MAX_PENS} 支，请先删除不用的笔", Toast.LENGTH_SHORT).show()
          return@setOnClickListener
        }
        val existing = InkPenBox.findMatching(pens, railTool, railColor, railWidth)
        if (existing != null) {
          Toast.makeText(this@NativeInkActivity, "当前笔已在笔盒中：「${existing.name}」", Toast.LENGTH_SHORT).show()
          return@setOnClickListener
        }
        val pen = InkPen(
          id = "pen-${System.currentTimeMillis()}",
          name = "${InkPenBox.toolLabel(railTool)} ${widthLabel(railWidth)}",
          tool = railTool,
          color = InkPenBox.intToHex(railColor),
          width = InkPenBox.normalizeWidth(railWidth) ?: railWidth,
        )
        pens = (pens + pen).toMutableList()
        InkPenBox.save(prefs, pens)
        render()
        Toast.makeText(this@NativeInkActivity, "已收藏当前笔：${pen.name}", Toast.LENGTH_SHORT).show()
      }
    }
    actions.addView(newBtn)
    actions.addView(collectBtn)
    content.addView(actions)
    content.addView(footerHint)

    dialog = AlertDialog.Builder(this)
      .setTitle("笔盒")
      .setView(content)
      .setNegativeButton("关闭", null)
      .show()
    render()
  }

  /** 笔盒的笔编辑对话框：名称、工具、颜色（预设色板 + 自定义色值）与线宽全部可改。 */
  private fun showPenEditorDialog(existing: InkPen?, onDone: (() -> Unit)? = null) {
    val prefs = getSharedPreferences(PREFS_INK, MODE_PRIVATE)
    var tool = existing?.tool ?: railTool
    var colorHex = existing?.color ?: InkPenBox.intToHex(railColor)
    var width = existing?.width ?: (InkPenBox.normalizeWidth(railWidth) ?: 4f)

    val content = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(18), dp(8), dp(18), dp(4))
    }

    fun sectionLabel(title: String): TextView = TextView(this).apply {
      text = title
      textSize = 11.5f
      typeface = Typeface.DEFAULT_BOLD
      setTextColor(Color.parseColor("#64748B"))
      setPadding(0, dp(10), 0, dp(4))
    }

    val nameInput = EditText(this).apply {
      hint = "例如：${InkPenBox.toolLabel(tool)} ${widthLabel(width)}"
      setText(existing?.name ?: "")
      textSize = 14f
      setTextColor(Color.parseColor("#142238"))
      setHintTextColor(Color.parseColor("#94A3B8"))
      isSingleLine = true
      filters = arrayOf(android.text.InputFilter.LengthFilter(16))
      setPadding(dp(10), dp(8), dp(10), dp(8))
      background = pillBg(Color.WHITE, Color.parseColor("#22142238"))
    }
    content.addView(sectionLabel("名称"))
    content.addView(nameInput, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

    // 工具选择：三枚带释义的胶囊
    content.addView(sectionLabel("工具"))
    val toolRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
    val toolChips = mutableListOf<Pair<InkCanvasView.Tool, TextView>>()
    val toolChoices = listOf(
      InkCanvasView.Tool.PEN to "钢笔",
      InkCanvasView.Tool.HIGHLIGHTER to "荧光笔",
      InkCanvasView.Tool.ERASER to "橡皮擦",
    )
    fun refreshToolChips() {
      for ((t, v) in toolChips) {
        val on = t == tool
        v.background = pillBg(
          if (on) Color.parseColor("#142238") else Color.WHITE,
          if (on) Color.TRANSPARENT else Color.parseColor("#22142238"),
        )
        v.setTextColor(if (on) Color.WHITE else Color.parseColor("#475569"))
      }
    }
    for ((t, label) in toolChoices) {
      val chip = TextView(this).apply {
        text = label
        textSize = 12f
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        setPadding(dp(6), dp(8), dp(6), dp(8))
        layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f).apply { marginEnd = dp(6) }
        setOnClickListener {
          tool = t
          refreshToolChips()
        }
      }
      toolChips.add(t to chip)
      toolRow.addView(chip)
    }
    content.addView(toolRow)
    refreshToolChips()

    // 颜色：预设色板 + 自定义色值输入
    content.addView(sectionLabel("颜色"))
    val swatchRow = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
    val swatchBox = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
    val swatchViews = mutableListOf<Pair<String, View>>()
    val hexInput = EditText(this).apply {
      setText(colorHex)
      textSize = 12.5f
      typeface = Typeface.MONOSPACE
      setTextColor(Color.parseColor("#334155"))
      hint = "#RRGGBB"
      setHintTextColor(Color.parseColor("#94A3B8"))
      isSingleLine = true
      filters = arrayOf(android.text.InputFilter.LengthFilter(7))
      setPadding(dp(8), dp(6), dp(8), dp(6))
      background = pillBg(Color.WHITE, Color.parseColor("#22142238"))
    }
    fun refreshSwatches() {
      for ((hex, view) in swatchViews) {
        val on = hex == colorHex
        view.background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(InkPenBox.hexToColor(hex) ?: Color.BLACK)
          setStroke(if (on) dp(3) else dp(1), if (on) Color.parseColor("#142238") else Color.parseColor("#22000000"))
        }
      }
    }
    var updatingHex = false
    for (hex in InkPenBox.COLORS) {
      val swatch = View(this).apply {
        layoutParams = LinearLayout.LayoutParams(dp(26), dp(26)).apply {
          marginEnd = dp(8)
          topMargin = dp(4)
          bottomMargin = dp(4)
        }
        setOnClickListener {
          colorHex = hex
          updatingHex = true
          hexInput.setText(hex)
          hexInput.setSelection(hexInput.text.length)
          updatingHex = false
          refreshSwatches()
        }
      }
      swatchViews.add(hex to swatch)
      swatchBox.addView(swatch)
    }
    swatchRow.addView(swatchBox)
    content.addView(swatchRow)
    content.addView(
      hexInput,
      LinearLayout.LayoutParams(dp(120), ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(4) },
    )
    hexInput.addTextChangedListener(object : android.text.TextWatcher {
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
      override fun afterTextChanged(s: android.text.Editable?) {
        if (updatingHex) return
        val normalized = InkPenBox.normalizeHex(s?.toString())
        if (normalized != null) {
          colorHex = normalized
          refreshSwatches()
        }
      }
    })
    refreshSwatches()

    // 线宽：预设档位 + 自定义数值（保留已有自定义值）
    content.addView(sectionLabel("线宽（${widthLabel(width)}）"))
    val widthRow = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
    val widthBox = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
    val widthChips = mutableListOf<Pair<Float, TextView>>()
    val widthChoices = (InkPenBox.WIDTHS + listOf(width)).map { InkPenBox.normalizeWidth(it) ?: it }.distinct().sorted()
    val widthTitle = content.getChildAt(content.childCount - 1) as TextView
    fun refreshWidthChips() {
      for ((w, v) in widthChips) {
        val on = kotlin.math.abs(w - width) < 0.01f
        v.background = pillBg(
          if (on) Color.parseColor("#142238") else Color.WHITE,
          if (on) Color.TRANSPARENT else Color.parseColor("#22142238"),
        )
        v.setTextColor(if (on) Color.WHITE else Color.parseColor("#475569"))
      }
      widthTitle.text = "线宽（${widthLabel(width)}）"
    }
    for (w in widthChoices) {
      val chip = TextView(this).apply {
        text = widthLabel(w)
        textSize = 11.5f
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        setPadding(dp(10), dp(6), dp(10), dp(6))
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)).apply {
          marginEnd = dp(6)
        }
        setOnClickListener {
          width = w
          refreshWidthChips()
        }
      }
      widthChips.add(w to chip)
      widthBox.addView(chip)
    }
    widthRow.addView(widthBox)
    content.addView(widthRow)
    refreshWidthChips()

    // 底部操作按钮
    val btnRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(0, dp(14), 0, dp(4))
    }
    val deleteBtn = TextView(this).apply {
      text = "删除"
      textSize = 12.5f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setTextColor(Color.parseColor("#A8422D"))
      background = pillBg(Color.WHITE, Color.parseColor("#55A8422D"))
      setPadding(dp(14), dp(8), dp(14), dp(8))
      visibility = if (existing != null) View.VISIBLE else View.GONE
    }
    val cancelBtn = TextView(this).apply {
      text = "取消"
      textSize = 12.5f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setTextColor(Color.parseColor("#475569"))
      background = pillBg(Color.WHITE, Color.parseColor("#22142238"))
      setPadding(dp(14), dp(8), dp(14), dp(8))
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
        marginStart = dp(8)
      }
    }
    val saveBtn = TextView(this).apply {
      text = "保存"
      textSize = 12.5f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setTextColor(Color.WHITE)
      background = pillBg(Color.parseColor("#142238"), Color.TRANSPARENT)
      setPadding(dp(18), dp(8), dp(18), dp(8))
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
        marginStart = dp(8)
      }
    }
    btnRow.addView(deleteBtn)
    btnRow.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
    btnRow.addView(cancelBtn)
    btnRow.addView(saveBtn)
    content.addView(btnRow)

    val dialog = AlertDialog.Builder(this)
      .setTitle(if (existing == null) "新建笔" else "编辑笔")
      .setView(ScrollView(this).apply { isVerticalScrollBarEnabled = false; addView(content) })
      .create()

    cancelBtn.setOnClickListener { dialog.dismiss() }
    deleteBtn.setOnClickListener {
      if (existing == null) return@setOnClickListener
      val list = InkPenBox.load(prefs).filterNot { it.id == existing.id }.toMutableList()
      InkPenBox.save(prefs, list)
      Toast.makeText(this, "已删除「${existing.name}」", Toast.LENGTH_SHORT).show()
      dialog.dismiss()
      onDone?.invoke()
    }
    saveBtn.setOnClickListener {
      val name = nameInput.text.toString().trim().ifBlank {
        "${InkPenBox.toolLabel(tool)} ${widthLabel(width)}"
      }.take(16)
      val hex = InkPenBox.normalizeHex(hexInput.text.toString())
      if (hex == null) {
        Toast.makeText(this, "颜色格式应为 #RRGGBB，例如 #142238", Toast.LENGTH_SHORT).show()
        return@setOnClickListener
      }
      val normalizedWidth = InkPenBox.normalizeWidth(width)
      if (normalizedWidth == null) {
        Toast.makeText(this, "线宽需在 1–16 之间", Toast.LENGTH_SHORT).show()
        return@setOnClickListener
      }
      val list = InkPenBox.load(prefs).toMutableList()
      if (existing != null) {
        val idx = list.indexOfFirst { it.id == existing.id }
        val updated = InkPen(existing.id, name, tool, hex, normalizedWidth)
        if (idx >= 0) list[idx] = updated else list.add(updated)
      } else {
        if (list.size >= InkPenBox.MAX_PENS) {
          Toast.makeText(this, "笔盒最多 ${InkPenBox.MAX_PENS} 支，请先删除不用的笔", Toast.LENGTH_SHORT).show()
          return@setOnClickListener
        }
        list.add(InkPen("pen-${System.currentTimeMillis()}", name, tool, hex, normalizedWidth))
      }
      InkPenBox.save(prefs, list)
      Toast.makeText(this, "已保存「$name」", Toast.LENGTH_SHORT).show()
      dialog.dismiss()
      onDone?.invoke()
    }
    dialog.show()
  }

  /**
   * v2.4.x：消费划词 WebView 左侧笔栏（与原生手写页同款 UI）带过来的一次性工具预置。
   * 预置由 MainActivity.openInkWithPdfAtPagePreset 写入；这里读取后立即删除，普通进入 / 无预置时直接返回。
   */
  private fun consumePendingInkPreset() {
    val prefs = getSharedPreferences(PREFS_INK, MODE_PRIVATE)
    val hasTool = prefs.contains(KEY_PENDING_TOOL)
    val hasColor = prefs.contains(KEY_PENDING_COLOR)
    val hasWidth = prefs.contains(KEY_PENDING_WIDTH)
    if (!hasTool && !hasColor && !hasWidth) return
    val toolName = prefs.getString(KEY_PENDING_TOOL, null)
    val colorHex = prefs.getString(KEY_PENDING_COLOR, null)
    val width = if (hasWidth) prefs.getFloat(KEY_PENDING_WIDTH, -1f) else -1f
    prefs.edit()
      .remove(KEY_PENDING_TOOL)
      .remove(KEY_PENDING_COLOR)
      .remove(KEY_PENDING_WIDTH)
      .apply()
    val tool = when (toolName?.lowercase()) {
      "pen" -> InkCanvasView.Tool.PEN
      "highlighter" -> InkCanvasView.Tool.HIGHLIGHTER
      "eraser" -> InkCanvasView.Tool.ERASER
      else -> null
    }
    val color = colorHex
      ?.takeIf { it.isNotBlank() }
      ?.let {
        try {
          Color.parseColor(it)
        } catch (_: Exception) {
          null
        }
      }
    applyRailSelectionFn?.invoke(tool, color, if (width > 0f) width else null)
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
   * v2.5 原生划词：左侧「划词」按钮在页内切换划词模式（不再跳 WebView 阅读器）。
   * 划词模式下点按选词、拖动选句、拖手柄调整，底部弹出操作条（高亮 / 摘录 / 收错题 / 问 AI / 复制）。
   */
  private fun toggleSelectMode() {
    if (pdfPath.isNullOrBlank()) {
      Toast.makeText(this, "当前手写本没有 PDF 文字层，无法划词", Toast.LENGTH_SHORT).show()
      return
    }
    if (!::inkView.isInitialized) return
    val next = !inkView.selectMode
    if (next && inkView.cropMode) inkView.cropMode = false
    inkView.selectMode = next
  }

  private fun refreshSelectRailButton() {
    val btn = selectRailBtn ?: return
    val active = ::inkView.isInitialized && inkView.selectMode
    if (active) {
      btn.setTextColor(Color.WHITE)
      btn.background = pillBg(Color.parseColor("#142238"), Color.TRANSPARENT)
    } else {
      btn.setTextColor(Color.parseColor("#2F4F78"))
      btn.background = pillBg(Color.parseColor("#1A3D5D82"), Color.parseColor("#333D5D82"))
    }
  }

  private fun buildSelectActionBar(): LinearLayout {
    val row = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      background = GradientDrawable().apply {
        cornerRadius = dp(24).toFloat()
        setColor(Color.parseColor("#F7FFFFFF"))
        setStroke(1, Color.parseColor("#1F142238"))
      }
      setPadding(dp(6), dp(4), dp(6), dp(4))
      elevation = dp(8).toFloat()
    }
    fun addBtn(label: String, primary: Boolean = false, onClick: () -> Unit) {
      val tv = TextView(this).apply {
        text = label
        textSize = 12.5f
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        setPadding(dp(11), dp(8), dp(11), dp(8))
        if (primary) {
          setTextColor(Color.WHITE)
          background = pillBg(Color.parseColor("#142238"), Color.TRANSPARENT)
        } else {
          setTextColor(Color.parseColor("#142238"))
        }
        setOnClickListener { onClick() }
      }
      row.addView(tv)
    }
    addBtn("高亮", primary = true) { onSelectAction("highlight") }
    addBtn("摘录") { onSelectAction("excerpt") }
    addBtn("收错题") { onSelectAction("mistake") }
    addBtn("问 AI") { onSelectAction("askAi") }
    addBtn("复制") { onSelectAction("copy") }
    addBtn("取消") { inkView.clearTextSelection() }
    return row
  }

  private fun onSelectAction(action: String) {
    if (!::inkView.isInitialized) return
    val text = inkView.selectedText().trim()
    if (text.isBlank()) {
      Toast.makeText(this, "请先选中文字", Toast.LENGTH_SHORT).show()
      return
    }
    val page = inkView.selectedPageOneBased()
    when (action) {
      "copy" -> {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        cm.setPrimaryClip(android.content.ClipData.newPlainText("NoteForge", text))
        Toast.makeText(this, "已复制 ${text.length} 字", Toast.LENGTH_SHORT).show()
      }
      "highlight" -> {
        val rects = inkView.selectedRectsNormalized()
        val payload = baseReaderAction("highlight", page, text).apply {
          put("color", "#f59e0b")
          val arr = JSONArray()
          for (r in rects) {
            arr.put(
              JSONObject().apply {
                put("x", round4(r.left))
                put("y", round4(r.top))
                put("w", round4(r.right - r.left))
                put("h", round4(r.bottom - r.top))
              },
            )
          }
          put("rects", arr)
        }
        // 先本地叠加显示，不等数据库回读；写库仍走前端 → Rust 单写入口。
        inkView.addLocalHighlight(page, rects, Color.parseColor("#f59e0b"))
        inkView.clearTextSelection()
        deliverReaderAction(payload, "已添加高亮批注")
      }
      "excerpt" -> {
        val payload = baseReaderAction("excerpt", page, text)
        inkView.clearTextSelection()
        deliverReaderAction(payload, "已保存为文字摘录")
      }
      "mistake" -> {
        val reasons = arrayOf("概念不清", "计算失误", "审题偏差", "记忆遗忘", "方法不会", "暂不选")
        AlertDialog.Builder(this)
          .setTitle("收入错题本 · 选择错因")
          .setItems(reasons) { _, which ->
            val reason = if (which == reasons.size - 1) "" else reasons[which]
            val payload = baseReaderAction("mistake", page, text).apply { put("reason", reason) }
            inkView.clearTextSelection()
            deliverReaderAction(
              payload,
              if (reason.isBlank()) "已收入错题本" else "已收入错题本（错因：$reason）",
            )
          }
          .setNegativeButton("取消", null)
          .show()
      }
      "askAi" -> {
        val payload = baseReaderAction("askAi", page, text)
        inkView.clearTextSelection()
        deliverReaderAction(payload, "已发送到 AI 助教") { returnToHostForAi() }
      }
    }
  }

  private fun baseReaderAction(action: String, page: Int, text: String): JSONObject =
    JSONObject().apply {
      put("action", action)
      put("docId", docId)
      put("docTitle", docTitle)
      put("page", page)
      put("text", text)
    }

  private fun round4(v: Float): Double = Math.round(v * 10000f) / 10000.0

  /**
   * 把划词动作写入桥接载荷并立即交给后台 WebView 的前端处理器（__noteforgeNativeReaderAction）；
   * 未送达时保留载荷，回到主界面由 MainActivity.onResume 兜底派发。
   */
  private fun deliverReaderAction(payload: JSONObject, okToast: String, then: (() -> Unit)? = null) {
    if (docId.isBlank() || docId == "default") {
      Toast.makeText(this, "当前文档未关联书库，无法保存", Toast.LENGTH_SHORT).show()
      return
    }
    val prefs = getSharedPreferences(PREFS_HARNESS_BRIDGE, MODE_PRIVATE)
    prefs.edit().putString(KEY_PENDING_READER_ACTION, payload.toString()).apply()
    deliverBridgeInBackground(KEY_PENDING_READER_ACTION, "__noteforgeNativeReaderAction") { delivered ->
      if (delivered) {
        Toast.makeText(this, okToast, Toast.LENGTH_SHORT).show()
      } else {
        Toast.makeText(this, "$okToast（回到主界面后自动写入）", Toast.LENGTH_LONG).show()
      }
      then?.invoke()
    }
  }

  /** 问 AI 需要用户直接看到 AI 面板：把 singleTask 的主界面切回前台（划词页随任务栈收起）。 */
  private fun returnToHostForAi() {
    try {
      startActivity(Intent(this, MainActivity::class.java))
    } catch (_: Exception) {
      Toast.makeText(this, "已发送到 AI 助教，请返回主界面查看", Toast.LENGTH_LONG).show()
    }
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

  /**
   * 把刚写进 SharedPreferences 的桥接载荷立即交给后台 MainActivity WebView 的前端处理器写入。
   * 成功时原生阅读页留在原地不退出；失败（主界面已销毁/处理器未就绪）时回调 false，
   * 由调用方保留载荷并 finish()，回到主界面后走 onResume 兜底派发。
   */
  private fun deliverBridgeInBackground(prefKey: String, globalFn: String, onDone: (Boolean) -> Unit) {
    val host = MainActivity.instance
    if (host == null || host.isDestroyed) {
      onDone(false)
      return
    }
    host.runOnUiThread {
      try {
        host.dispatchPendingBridgeNow(prefKey, globalFn) { ok -> onDone(ok) }
      } catch (_: Exception) {
        onDone(false)
      }
    }
  }

  /**
   * Saves the cropped region as a local excerpt clip (or a structured mistake note), hands it to the
   * background WebView bridge immediately and stays on the current page (only falls back to finish()
   * when the main WebView cannot receive it).
   */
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
        deliverBridgeInBackground("pending_clip_note_json", "__noteforgeNativeClipNote") { delivered ->
          if (delivered) {
            val okText = if (asMistake) {
              if (mistakeReason.isNotBlank()) {
                "截图已收入错题本（错因：$mistakeReason），并生成重刷闪卡"
              } else {
                "截图已收入错题本，并生成重刷闪卡"
              }
            } else {
              "已保存截图笔记（留在当前页）"
            }
            Toast.makeText(this, okText, Toast.LENGTH_LONG).show()
          } else {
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
        }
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
            deliverBridgeInBackground("pending_task_json", "__noteforgeNativeHarnessTask") { delivered ->
              if (delivered) {
                Toast.makeText(this, "截图已送入 Harness 队列（留在当前页）", Toast.LENGTH_LONG).show()
              } else {
                Toast.makeText(this, "截图已生成，回到主界面后自动送入 Harness 队列", Toast.LENGTH_LONG).show()
                finish()
              }
            }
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

  /** 全圆角胶囊背景：左下角「页码 · 书签」折叠按钮用。 */
  private fun capsuleBg(fill: Int, stroke: Int): GradientDrawable =
    GradientDrawable().apply {
      cornerRadius = dp(20).toFloat()
      setColor(fill)
      if (stroke != Color.TRANSPARENT) setStroke(1, stroke)
    }

  /** 原生手写页书签（按文档保存页码列表，存 SharedPreferences，独立于 WebView 划词页书签）。 */
  private fun nativeBookmarksKey(): String = "native_bookmarks_$docId"

  private fun loadNativeBookmarks(): MutableList<Int> {
    val raw = getSharedPreferences(PREFS_INK, MODE_PRIVATE)
      .getString(nativeBookmarksKey(), null) ?: return mutableListOf()
    return try {
      val arr = JSONArray(raw)
      val out = sortedSetOf<Int>()
      for (i in 0 until arr.length()) {
        val p = arr.optInt(i, 0)
        if (p > 0) out.add(p)
      }
      out.toMutableList()
    } catch (_: Exception) {
      mutableListOf()
    }
  }

  private fun saveNativeBookmarks(list: List<Int>) {
    val arr = JSONArray()
    for (p in list) arr.put(p)
    getSharedPreferences(PREFS_INK, MODE_PRIVATE)
      .edit()
      .putString(nativeBookmarksKey(), arr.toString())
      .putLong("${nativeBookmarksKey()}_updated_at", System.currentTimeMillis())
      .apply()
  }

  /** 原生手写页当前页码（带时间戳，供划词 WebView / 跨端同步读取与回写）。 */
  private fun saveNativeReadingPage(page: Int) {
    val normalized = max(1, page)
    val prefs = getSharedPreferences(PREFS_INK, MODE_PRIVATE)
    val key = "native_reader_page_$docId"
    val stamp = System.currentTimeMillis()
    prefs.edit()
      .putString(key, normalized.toString())
      .putLong("${key}_updated_at", stamp)
      .apply()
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

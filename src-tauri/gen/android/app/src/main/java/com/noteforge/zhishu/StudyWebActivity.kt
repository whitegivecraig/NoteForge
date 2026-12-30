package com.noteforge.zhishu

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * v1.3 Batch 3 学习 Web：Android 原生学习浏览器。
 *
 * - 直接使用系统 WebView（持久化 Cookie，不受 iframe X-Frame-Options / CSP 限制）；
 * - 「截屏入课程」把当前可视区域画进 PNG，连同用途（笔记 / 错题 / Harness）写入
 *   noteforge_ink_prefs 的 pending_web_capture_json，由 MainActivity.onResume 回传前端；
 * - 「抓取文字」通过 evaluateJavascript 提取标题与正文（最多 50,000 字）回传；
 * - 下载监听拦截 PDF / EPUB / TXT / MD / 图片，带 Cookie 下载到缓存目录后回传 localPath。
 */
class StudyWebActivity : Activity() {
    companion object {
        const val EXTRA_URL = "url"
        const val EXTRA_TITLE = "title"
        const val EXTRA_COURSE_ID = "course_id"
        const val EXTRA_COURSE_NAME = "course_name"

        private const val PREFS_INK = "noteforge_ink_prefs"
        private const val KEY_PENDING_WEB_CAPTURE = "pending_web_capture_json"
        private const val DESKTOP_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
        private val ALLOWED_DOWNLOAD_EXTS =
            setOf("pdf", "epub", "md", "markdown", "txt", "png", "jpg", "jpeg")
    }

    private lateinit var webView: WebView
    private lateinit var titleBar: LinearLayout
    private lateinit var titleView: TextView
    private lateinit var urlView: TextView
    private lateinit var toolbarTitleView: TextView
    private lateinit var uaToggle: Button
    private var mobileUserAgent: String = ""
    private var desktopMode = false
    private var courseId: String = ""
    private var courseName: String = ""
    private var initialUrl: String = ""
    private var initialTitle: String = ""

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        initialUrl = intent.getStringExtra(EXTRA_URL)?.trim().orEmpty()
        initialTitle = intent.getStringExtra(EXTRA_TITLE)?.trim().orEmpty()
        courseId = intent.getStringExtra(EXTRA_COURSE_ID)?.trim().orEmpty()
        courseName = intent.getStringExtra(EXTRA_COURSE_NAME)?.trim().orEmpty()
        if (!initialUrl.startsWith("http://", ignoreCase = true) &&
            !initialUrl.startsWith("https://", ignoreCase = true)
        ) {
            Toast.makeText(this, "仅支持打开 http / https 学习网页", Toast.LENGTH_SHORT).show()
            finish()
            return
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#F4F0E8"))
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val bottomInset = maxOf(bars.bottom, ime.bottom)
            view.setPadding(bars.left, bars.top, bars.right, bottomInset)
            if (ime.bottom > 0 && ::webView.isInitialized) {
                webView.post {
                    webView.evaluateJavascript(
                        "(function(){try{var el=document.activeElement;if(el&&el.scrollIntoView){el.scrollIntoView({block:'nearest',inline:'nearest'});}}catch(e){}})()",
                        null,
                    )
                }
            }
            insets
        }

        root.addView(buildToolbar())
        titleBar = buildTitleBar()
        root.addView(
            titleBar,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ),
        )

        webView = WebView(this)
        root.addView(
            webView,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            ),
        )
        setupWebView()
        setContentView(root)
        // v2.1 Batch 1：横屏把标题并入工具栏单行、隐藏第二行 titleBar，给网页多留 ~36dp 纵向视野。
        applyTitleBarMode(resources.configuration)
        webView.loadUrl(initialUrl)
    }

    /**
     * v2.1 Batch 1：横屏（orientation == LANDSCAPE，或宽屏横置 width > height 且 screenWidthDp >= 720）
     * 启用单行工具栏标题；竖屏仍保持「标题 + URL」两行，避免平板上竖屏丢失完整标题与链接。
     */
    private fun isLandscapeWide(config: Configuration = resources.configuration): Boolean {
        val orientationLandscape = config.orientation == Configuration.ORIENTATION_LANDSCAPE
        val wideLandscape = config.screenWidthDp > config.screenHeightDp && config.screenWidthDp >= 720
        return orientationLandscape || wideLandscape
    }

    private fun applyTitleBarMode(config: Configuration = resources.configuration) {
        if (!::titleBar.isInitialized || !::toolbarTitleView.isInitialized) return
        val inlineTitle = isLandscapeWide(config)
        titleBar.visibility = if (inlineTitle) View.GONE else View.VISIBLE
        toolbarTitleView.visibility = if (inlineTitle) View.VISIBLE else View.GONE
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        applyTitleBarMode(newConfig)
    }

    private fun showFullTitleToast() {
        val fullTitle = (if (::titleView.isInitialized) titleView.text?.toString() else null)
            ?.trim().orEmpty().ifBlank { initialTitle.ifBlank { "学习 Web" } }
        val liveUrl = if (::webView.isInitialized) webView.url else null
        val fullUrl = (if (::urlView.isInitialized) urlView.text?.toString() else null)
            ?.trim().orEmpty().ifBlank { liveUrl ?: initialUrl }
        Toast.makeText(this, "$fullTitle\n$fullUrl", Toast.LENGTH_LONG).show()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun toolbarButton(label: String, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            textSize = 12f
            isAllCaps = false
            minWidth = 0
            minimumWidth = 0
            setPadding(dp(8), dp(4), dp(8), dp(4))
            setBackgroundColor(Color.parseColor("#EDE6D8"))
            setTextColor(Color.parseColor("#142238"))
            setOnClickListener { onClick() }
        }
    }

    private fun buildToolbar(): LinearLayout {
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = android.view.Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#F4F0E8"))
            setPadding(dp(6), dp(6), dp(6), dp(4))
        }
        bar.addView(toolbarButton("← 返回") { finish() })
        bar.addView(toolbarButton("后退") { if (webView.canGoBack()) webView.goBack() })
        bar.addView(toolbarButton("前进") { if (webView.canGoForward()) webView.goForward() })
        bar.addView(toolbarButton("刷新") { webView.reload() })

        uaToggle = toolbarButton("桌面版") { toggleUserAgent() }
        bar.addView(uaToggle)
        bar.addView(toolbarButton("截屏入课程") { showScreenshotDialog() })
        bar.addView(toolbarButton("抓取文字") { capturePageText() })

        // 横屏单行顶栏标题：weight = 1f 吃掉剩余宽度，单行截断；点击 Toast 展示完整标题与 URL。
        toolbarTitleView = TextView(this).apply {
            text = initialTitle.ifBlank { "学习 Web" }
            textSize = 12f
            setTextColor(Color.parseColor("#142238"))
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
            gravity = android.view.Gravity.CENTER_VERTICAL
            setPadding(dp(6), 0, dp(6), 0)
            visibility = View.GONE
            setOnClickListener { showFullTitleToast() }
        }
        bar.addView(
            toolbarTitleView,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
        )

        if (courseName.isNotBlank()) {
            val pill = TextView(this).apply {
                text = "→ $courseName"
                textSize = 12f
                setTextColor(Color.parseColor("#1D5C8A"))
                setBackgroundColor(Color.parseColor("#DCE9F2"))
                setPadding(dp(8), dp(5), dp(8), dp(5))
                maxLines = 1
                setOnClickListener {
                    Toast.makeText(
                        this@StudyWebActivity,
                        "当前目标课程：$courseName（截图 / 下载 / 抓取都会导入这门课）",
                        Toast.LENGTH_SHORT,
                    ).show()
                }
            }
            bar.addView(pill)
        }
        return bar
    }

    private fun buildTitleBar(): LinearLayout {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#FBF8F2"))
            setPadding(dp(10), dp(2), dp(10), dp(6))
        }
        titleView = TextView(this).apply {
            text = initialTitle.ifBlank { "学习 Web" }
            textSize = 13f
            setTextColor(Color.parseColor("#142238"))
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        urlView = TextView(this).apply {
            text = initialUrl
            textSize = 10f
            setTextColor(Color.parseColor("#7A8798"))
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
        }
        row.addView(titleView)
        row.addView(urlView)
        return row
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val settings = webView.settings
        mobileUserAgent = settings.userAgentString ?: ""
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.loadsImagesAutomatically = true
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
        settings.builtInZoomControls = true
        settings.displayZoomControls = false
        settings.setSupportZoom(true)
        settings.mediaPlaybackRequiresUserGesture = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        settings.cacheMode = WebSettings.LOAD_DEFAULT

        val cookies = CookieManager.getInstance()
        cookies.setAcceptCookie(true)
        cookies.setAcceptThirdPartyCookies(webView, true)

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val target = request?.url?.toString().orEmpty()
                if (target.startsWith("http://", ignoreCase = true) ||
                    target.startsWith("https://", ignoreCase = true)
                ) {
                    return false
                }
                return true
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                val pageTitle = view?.title?.trim().orEmpty()
                if (pageTitle.isNotBlank()) {
                    titleView.text = pageTitle
                    toolbarTitleView.text = pageTitle
                }
                urlView.text = url ?: initialUrl
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onReceivedTitle(view: WebView?, title: String?) {
                if (!title.isNullOrBlank()) {
                    titleView.text = title
                    toolbarTitleView.text = title
                }
            }
        }
        webView.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            handleDownload(url, userAgent, contentDisposition, mimetype)
        }
    }

    private fun toggleUserAgent() {
        desktopMode = !desktopMode
        webView.settings.userAgentString = if (desktopMode) {
            DESKTOP_UA
        } else {
            mobileUserAgent.ifBlank { DESKTOP_UA }
        }
        webView.settings.useWideViewPort = true
        webView.settings.loadWithOverviewMode = true
        uaToggle.text = if (desktopMode) "移动版" else "桌面版"
        webView.reload()
    }

    @Deprecated("Deprecated in Java")
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        // 系统返回/侧滑手势直接返回 NoteForge 主界面；网页历史后退使用顶部「后退」按钮。
        finish()
    }

    private fun deliverCapture(payload: JSONObject): Int {
        val prefs = getSharedPreferences(PREFS_INK, Context.MODE_PRIVATE)
        val existing = prefs.getString(KEY_PENDING_WEB_CAPTURE, null)
        val queue = JSONArray()
        if (!existing.isNullOrBlank()) {
            try {
                val trimmed = existing.trim()
                if (trimmed.startsWith("[")) {
                    val old = JSONArray(trimmed)
                    for (i in 0 until old.length()) {
                        old.opt(i)?.let { queue.put(it) }
                    }
                } else {
                    queue.put(JSONObject(trimmed))
                }
            } catch (_: Exception) {
            }
        }
        queue.put(payload)
        prefs.edit().putString(KEY_PENDING_WEB_CAPTURE, queue.toString()).apply()
        return queue.length()
    }

    private fun captureWebViewBitmap(): Bitmap? {
        if (!::webView.isInitialized) return null
        val width = webView.width
        val height = webView.height
        if (width <= 0 || height <= 0) return null
        return try {
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)
            webView.draw(canvas)
            bitmap
        } catch (_: Exception) {
            null
        }
    }

    private fun showScreenshotDialog() {
        val bitmap = captureWebViewBitmap()
        if (bitmap == null) {
            Toast.makeText(this, "当前页面还没渲染完成，请稍后再试", Toast.LENGTH_SHORT).show()
            return
        }
        val input = EditText(this).apply {
            hint = "可选：简短备注（收入错题本时作为错因）"
            inputType = InputType.TYPE_CLASS_TEXT
            setSingleLine(false)
            minLines = 2
        }
        val wrapper = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(20), dp(4))
            addView(input)
        }

        fun submit(action: String) {
            val note = input.text?.toString()?.trim().orEmpty()
            val timestamp = System.currentTimeMillis()
            val fileName = "web_$timestamp.png"
            val pageUrl = webView.url ?: initialUrl
            val pageTitle = webView.title?.trim().orEmpty().ifBlank { initialTitle }
            Thread {
                try {
                    // Must match MainActivity / NativeInkActivity / Rust app_data_dir()/clips
                    val clipsDir = File(filesDir.parentFile ?: filesDir, "clips")
                    if (!clipsDir.exists()) clipsDir.mkdirs()
                    val outFile = File(clipsDir, fileName)
                    FileOutputStream(outFile).use { stream ->
                        bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream)
                    }
                    val payload = JSONObject().apply {
                        put("kind", "screenshot")
                        put("action", action)
                        put("courseId", courseId)
                        put("courseName", courseName)
                        put("fileName", fileName)
                        put("imagePath", outFile.absolutePath)
                        put("pageUrl", pageUrl)
                        put("pageTitle", pageTitle)
                        put("note", note)
                        if (action == "mistake" && note.isNotBlank()) {
                            put("reason", note)
                        }
                    }
                    val pendingCount = deliverCapture(payload)
                    runOnUiThread {
                        val baseTip = when (action) {
                            "mistake" -> "截图已保存，返回 NoteForge 自动收入错题本并建重刷闪卡"
                            "harness" -> "截图已保存，返回 NoteForge 自动交给 Harness 解题"
                            else -> "截图已保存，返回 NoteForge 自动存为课程笔记"
                        }
                        val tip = if (pendingCount > 1) {
                            "已累计 $pendingCount 项待导入，可继续浏览；$baseTip"
                        } else {
                            "可继续浏览；$baseTip"
                        }
                        Toast.makeText(this, tip, Toast.LENGTH_LONG).show()
                    }
                } catch (_: Exception) {
                    runOnUiThread {
                        Toast.makeText(this, "保存截图失败，请重试", Toast.LENGTH_SHORT).show()
                    }
                }
            }.start()
        }

        AlertDialog.Builder(this)
            .setTitle("截屏入课程${if (courseName.isNotBlank()) " · $courseName" else ""}")
            .setView(wrapper)
            .setPositiveButton("存为笔记") { _, _ -> submit("note") }
            .setNeutralButton("收入错题本") { _, _ -> submit("mistake") }
            .setNegativeButton("交给 Harness") { _, _ -> submit("harness") }
            .show()
    }

    private fun capturePageText() {
        val js = "(function(){try{return JSON.stringify({title:document.title||'',url:location.href||'',text:(document.body?document.body.innerText:'').slice(0,50000)});}catch(e){return JSON.stringify({title:'',url:location.href||'',text:''});}})()"
        webView.evaluateJavascript(js) { raw ->
            try {
                val unquoted = if (raw.startsWith("\"") && raw.endsWith("\"")) {
                    JSONObject("{\"v\":$raw}").optString("v")
                } else {
                    raw
                }
                val info = JSONObject(unquoted)
                val pageTitle = info.optString("title").trim().ifBlank { initialTitle.ifBlank { "网页正文" } }
                val pageUrl = info.optString("url").trim().ifBlank { webView.url ?: initialUrl }
                val text = info.optString("text").trim()
                if (text.isBlank()) {
                    Toast.makeText(this, "当前页面没有可抓取的正文", Toast.LENGTH_SHORT).show()
                    return@evaluateJavascript
                }
                val payload = JSONObject().apply {
                    put("kind", "text")
                    put("courseId", courseId)
                    put("courseName", courseName)
                    put("pageUrl", pageUrl)
                    put("pageTitle", pageTitle)
                    put("text", text.take(50000))
                    put("note", "")
                }
                val pendingCount = deliverCapture(payload)
                val tip = if (pendingCount > 1) {
                    "已抓取网页正文（待导入 $pendingCount 篇），可继续浏览；返回 NoteForge 后自动存为课程笔记"
                } else {
                    "已抓取网页正文，可继续浏览；返回 NoteForge 后自动存为课程笔记"
                }
                Toast.makeText(this, tip, Toast.LENGTH_LONG).show()
            } catch (_: Exception) {
                Toast.makeText(this, "抓取网页正文失败，请重试", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun sanitizeFileName(name: String): String {
        val cleaned = name.replace(Regex("[\\\\/:*?\"<>|\\s]+"), "_").trim('_')
        return if (cleaned.isBlank()) "web_download_${System.currentTimeMillis()}" else cleaned
    }

    private fun handleDownload(
        url: String,
        userAgent: String,
        contentDisposition: String?,
        mimetype: String?,
    ) {
        val guessed = URLUtil.guessFileName(url, contentDisposition, mimetype)
        val ext = guessed.substringAfterLast('.', "").lowercase()
        if (ext.isBlank() || ext !in ALLOWED_DOWNLOAD_EXTS) {
            Toast.makeText(this, "仅支持下载 PDF / EPUB / TXT / MD / 图片文件", Toast.LENGTH_SHORT).show()
            return
        }
        val fileName = sanitizeFileName(guessed)
        Toast.makeText(this, "开始下载：$fileName", Toast.LENGTH_SHORT).show()
        val pageUrl = webView.url ?: initialUrl
        val pageTitle = webView.title?.trim().orEmpty().ifBlank { initialTitle }
        val ua = userAgent.ifBlank { webView.settings.userAgentString ?: "" }

        Thread {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 15000
                    readTimeout = 30000
                    instanceFollowRedirects = true
                    setRequestProperty("User-Agent", ua)
                    CookieManager.getInstance().getCookie(url)?.let { cookie ->
                        setRequestProperty("Cookie", cookie)
                    }
                }
                conn.connect()
                val code = conn.responseCode
                if (code !in 200..299) {
                    throw IllegalStateException("HTTP $code")
                }
                val dir = File(cacheDir, "web_downloads")
                if (!dir.exists()) dir.mkdirs()
                val target = File(dir, fileName)
                conn.inputStream.use { input ->
                    FileOutputStream(target).use { output ->
                        input.copyTo(output)
                    }
                }
                val payload = JSONObject().apply {
                    put("kind", "download")
                    put("courseId", courseId)
                    put("courseName", courseName)
                    put("localPath", target.absolutePath)
                    put("fileName", fileName)
                    put("pageUrl", pageUrl)
                    put("pageTitle", pageTitle)
                    put("note", "")
                }
                val pendingCount = deliverCapture(payload)
                runOnUiThread {
                    Toast.makeText(
                        this,
                        if (pendingCount > 1) {
                            "下载完成：$fileName（累计 $pendingCount 项待导入），可继续浏览；返回 NoteForge 后自动导入课程书架"
                        } else {
                            "下载完成：$fileName，可继续浏览；返回 NoteForge 后自动导入课程书架"
                        },
                        Toast.LENGTH_LONG,
                    ).show()
                }
            } catch (_: Exception) {
                runOnUiThread {
                    Toast.makeText(this, "下载失败，请检查网络或登录状态后重试", Toast.LENGTH_SHORT).show()
                }
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Exception) {
                }
            }
        }.start()
    }
}

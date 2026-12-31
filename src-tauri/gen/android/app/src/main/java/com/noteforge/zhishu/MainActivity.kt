package com.noteforge.zhishu

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.speech.tts.TextToSpeech
import android.util.Base64
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.SocketTimeoutException
import java.net.URL
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : TauriActivity() {
  private var bridgeWebView: WebView? = null
  private val syncBusy = AtomicBoolean(false)
  private val discoverBusy = AtomicBoolean(false)
  /** v2.3.0 拍题：系统相机输出到 cacheDir 的临时文件（Activity 回传前暂存）。 */
  private var pendingQuestionCameraFile: File? = null
  private var ttsEngine: TextToSpeech? = null
  @Volatile private var ttsReady = false
  @Volatile private var pendingTts: Triple<String, String, Float>? = null
  private val ocrRecognizer by lazy {
    TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build())
  }

  inner class NativeBridge {
    @JavascriptInterface
    fun isAvailable(): Boolean = true

    /** Sync Android system status/navigation bars with the WebView light/dark theme. */
    @JavascriptInterface
    fun setSystemTheme(isDark: Boolean) {
      runOnUiThread {
        applySystemBarTheme(isDark)
      }
    }

    /**
     * v1.1.5 应用内更新：用系统默认浏览器打开 Release 页面或安装包下载链接。
     * 仅接受 http / https，避免 js / file 等协议被误用。
     */
    @JavascriptInterface
    fun openExternalUrl(url: String) {
      try {
        val target = url.trim()
        if (!target.startsWith("http://", ignoreCase = true) && !target.startsWith("https://", ignoreCase = true)) {
          return
        }
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(target))
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runOnUiThread {
          try {
            startActivity(intent)
          } catch (_: Exception) {
          }
        }
      } catch (_: Exception) {
      }
    }

    /**
     * 搜索同一 Wi-Fi 下开着「局域网直连同步」的电脑：向 UDP 8765 广播探测口令，
     * 收集 1.8 秒内的回包（只含地址/端口/版本，不含配对码），通过
     * window.__onLanDiscovered({ok, servers:[{url,port,version}]}) 回调给页面。
     * 配对码仍需用户输入电脑屏幕上显示的 6 位，自动发现只省掉手输 IP。
     */
    @JavascriptInterface
    fun discoverLan(port: Int) {
      val targetPort = if (port > 0) port else 8765
      if (!discoverBusy.compareAndSet(false, true)) return
      Thread {
        val servers = JSONArray()
        val seen = HashSet<String>()
        try {
          val socket = DatagramSocket()
          try {
            socket.broadcast = true
            // 广播地址：全网 255.255.255.255 + 各网卡定向广播（手机热点/部分路由器会丢弃前者）
            val targets = LinkedHashSet<InetAddress>()
            try {
              targets.add(InetAddress.getByName("255.255.255.255"))
            } catch (_: Exception) {
            }
            try {
              val ifs = NetworkInterface.getNetworkInterfaces()
              while (ifs != null && ifs.hasMoreElements()) {
                val nif = ifs.nextElement()
                if (!nif.isUp || nif.isLoopback) continue
                for (addr in nif.interfaceAddresses) {
                  val broadcast = addr.broadcast
                  if (broadcast != null) targets.add(broadcast)
                }
              }
            } catch (_: Exception) {
            }
            val probe = "NOTEFORGE_DISCOVER_V1".toByteArray(Charsets.UTF_8)
            for (target in targets) {
              try {
                socket.send(DatagramPacket(probe, probe.size, target, targetPort))
              } catch (_: Exception) {
              }
            }
            socket.soTimeout = 350
            val deadline = System.currentTimeMillis() + 1800
            val buffer = ByteArray(2048)
            while (System.currentTimeMillis() < deadline) {
              val packet = DatagramPacket(buffer, buffer.size)
              try {
                socket.receive(packet)
              } catch (_: SocketTimeoutException) {
                continue
              } catch (_: Exception) {
                break
              }
              try {
                val text = String(packet.data, 0, packet.length, Charsets.UTF_8)
                val obj = JSONObject(text)
                if (obj.optString("app") == "NoteForge") {
                  val urls = obj.optJSONArray("urls")
                  val fallback = "http://${packet.address.hostAddress}:${obj.optInt("port", targetPort)}"
                  val url = if (urls != null && urls.length() > 0) urls.optString(0) else fallback
                  if (url.isNotBlank() && seen.add(url)) {
                    servers.put(
                      JSONObject().apply {
                        put("url", url)
                        put("port", obj.optInt("port", targetPort))
                        put("version", obj.optString("version"))
                      },
                    )
                  }
                }
              } catch (_: Exception) {
              }
            }
          } finally {
            try {
              socket.close()
            } catch (_: Exception) {
            }
          }
        } catch (_: Exception) {
        }
        discoverBusy.set(false)
        notifyJsDiscovered(
          JSONObject().apply {
            put("ok", true)
            put("servers", servers)
          },
        )
      }.start()
    }

    @JavascriptInterface
    fun openInk(docId: String, title: String, pageNumber: Int) {
      openInkWithPdf(docId, title, pageNumber, "")
    }

    /**
     * v1.3 Batch 3 学习 Web：打开原生学习浏览器 StudyWebActivity，
     * 保留登录 Cookie，并带上当前目标课程用于截图 / 下载 / 抓取回传。
     */
    @JavascriptInterface
    fun openStudyWeb(url: String, title: String, courseId: String, courseName: String) {
      try {
        val target = url.trim()
        if (!target.startsWith("http://", ignoreCase = true) &&
          !target.startsWith("https://", ignoreCase = true)
        ) {
          return
        }
        runOnUiThread {
          try {
            val intent = Intent(this@MainActivity, StudyWebActivity::class.java).apply {
              putExtra(StudyWebActivity.EXTRA_URL, target)
              putExtra(StudyWebActivity.EXTRA_TITLE, title)
              putExtra(StudyWebActivity.EXTRA_COURSE_ID, courseId)
              putExtra(StudyWebActivity.EXTRA_COURSE_NAME, courseName)
            }
            startActivity(intent)
          } catch (_: Exception) {
          }
        }
      } catch (_: Exception) {
      }
    }

    @JavascriptInterface
    fun openInkWithPdf(docId: String, title: String, pageNumber: Int, pdfPath: String) {
      runOnUiThread {
        val intent = Intent(this@MainActivity, NativeInkActivity::class.java).apply {
          putExtra(NativeInkActivity.EXTRA_DOC_ID, docId)
          putExtra(NativeInkActivity.EXTRA_TITLE, title)
          putExtra(NativeInkActivity.EXTRA_PAGE, pageNumber)
          if (pdfPath.isNotBlank()) {
            putExtra(NativeInkActivity.EXTRA_PDF_PATH, pdfPath)
          }
        }
        startActivity(intent)
      }
    }

    private fun authHeader(username: String, password: String): String {
      return if (username.isBlank() && password.isBlank()) {
        ""
      } else {
        "Basic " + Base64.encodeToString("$username:$password".toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
      }
    }

    private fun applyAuth(conn: HttpURLConnection, auth: String) {
      if (auth.isNotEmpty()) conn.setRequestProperty("Authorization", auth)
    }

    private fun httpHint(code: Int): String = when (code) {
      401 -> "口令不正确（HTTP 401）：连电脑端局域网同步时请检查 6 位配对码是否与电脑上显示一致；连 WebDAV 时检查账号或应用密码"
      429 -> "配对码错误次数过多，已临时锁定（HTTP 429）：请等 1 分钟后再试，或在电脑端点「停止服务」重新开启以生成新配对码"
      403 -> "没有权限（HTTP 403）"
      404 -> "远端不存在（HTTP 404）"
      in 500..599 -> "同步服务暂时异常（HTTP $code）"
      else -> "HTTP $code"
    }

    private fun ensureOk(code: Int, action: String) {
      if (code !in 200..299) throw IllegalStateException("${action}失败：${httpHint(code)}")
    }

    /**
     * Bidirectional native ink JSON + library PDF/book + sync-bundle.json sync over HTTP/WebDAV.
     * Works 100% natively on Android via HttpURLConnection (no curl CLI, 64KB streaming for huge PDFs).
     *
     * v2.3.0 手机版：syncAttachments = false 时走「仅文字同步」——跳过第 3 步书籍/附件（PDF/电子书）
     * 的上传与下载，只同步文字数据、手写笔迹、任务截图与笔记截图，防止自动拉取全量 PDF 占满手机存储。
     */
    @JavascriptInterface
    fun syncNativeAll(baseUrl: String, localBundleJson: String, username: String, password: String, syncAttachments: Boolean) {
      val cleanBase = baseUrl.trim().trimEnd('/')
      val auth = authHeader(username, password)
      if (!syncBusy.compareAndSet(false, true)) {
        val busyPayload = JSONObject().apply {
          put("ok", false)
          put("error", "上一次同步仍在进行中，请等待完成后再试")
        }
        notifyJsInkSynced(busyPayload)
        return
      }
      Thread {
        var uploadedInk = 0
        var downloadedInk = 0
        var uploadedDocs = 0
        var downloadedDocs = 0
        var skippedDocs = 0
        var captureUploaded = 0
        var captureDownloaded = 0
        var clipUploaded = 0
        var clipDownloaded = 0
        var remoteBundleToMerge = ""
        try {
          if (cleanBase.isEmpty()) throw IllegalArgumentException("请先填写同步地址")

          fun mkcol(url: String) {
            try {
              val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "MKCOL"
                connectTimeout = 5000
                readTimeout = 5000
                applyAuth(this, auth)
              }
              conn.responseCode
              conn.disconnect()
            } catch (_: Exception) {
            }
          }
          mkcol("$cleanBase/noteforge")
          mkcol("$cleanBase/noteforge/ink")
          mkcol("$cleanBase/noteforge/library")
          mkcol("$cleanBase/noteforge/clips")

          fun headRemote(remoteUrl: String): Pair<Int, Long> {
            val head = (URL(remoteUrl).openConnection() as HttpURLConnection).apply {
              requestMethod = "HEAD"
              connectTimeout = 5000
              readTimeout = 5000
              applyAuth(this, auth)
            }
            try {
              val code = head.responseCode
              return code to head.contentLengthLong
            } finally {
              head.disconnect()
            }
          }

          fun uploadLocalFile(remoteUrl: String, localFile: File, action: String) {
            val put = (URL(remoteUrl).openConnection() as HttpURLConnection).apply {
              requestMethod = "PUT"
              doOutput = true
              setFixedLengthStreamingMode(localFile.length())
              connectTimeout = 8000
              readTimeout = 180000
              setRequestProperty("Content-Type", "application/octet-stream")
              applyAuth(this, auth)
            }
            try {
              localFile.inputStream().use { input ->
                put.outputStream.use { output -> input.copyTo(output, 64 * 1024) }
              }
              ensureOk(put.responseCode, action)
            } finally {
              put.disconnect()
            }
          }

          fun downloadToFile(remoteUrl: String, dest: File, label: String): Boolean {
            val get = (URL(remoteUrl).openConnection() as HttpURLConnection).apply {
              requestMethod = "GET"
              connectTimeout = 8000
              readTimeout = 180000
              applyAuth(this, auth)
            }
            try {
              val code = get.responseCode
              if (code == 404) return false
              if (code !in 200..299) throw IllegalStateException("下载${label}失败：${httpHint(code)}")
              val expected = get.contentLengthLong
              val parent = dest.parentFile ?: filesDir
              if (!parent.exists()) parent.mkdirs()
              val part = File(parent, ".${dest.name}.part")
              if (part.exists()) part.delete()
              try {
                get.inputStream.use { input ->
                  part.outputStream().use { output -> input.copyTo(output, 64 * 1024) }
                }
                if (expected >= 0 && part.length() != expected) {
                  throw IllegalStateException("下载${label}不完整，请重试")
                }
                if (dest.exists()) dest.delete()
                if (!part.renameTo(dest)) {
                  part.copyTo(dest, true)
                  part.delete()
                }
              } finally {
                if (part.exists()) part.delete()
              }
              return true
            } finally {
              get.disconnect()
            }
          }

          // 1. Pull remote sync-bundle.json if present (PC serves its live database snapshot)
          try {
            val getBundle = (URL("$cleanBase/noteforge/sync-bundle.json").openConnection() as HttpURLConnection).apply {
              requestMethod = "GET"
              connectTimeout = 6000
              readTimeout = 15000
              applyAuth(this, auth)
            }
            val bundleCode = getBundle.responseCode
            if (bundleCode in 200..299) {
              remoteBundleToMerge = getBundle.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } else if (bundleCode != 404) {
              getBundle.disconnect()
              throw IllegalStateException("读取电脑端同步数据失败：${httpHint(bundleCode)}")
            }
            getBundle.disconnect()
          } catch (err: IllegalStateException) {
            throw err
          } catch (err: Exception) {
            val raw = err.message ?: "网络异常"
            throw IllegalStateException("无法连接电脑端同步服务：请确认两台设备在同一 Wi-Fi、电脑端 NoteForge 正在运行、已在电脑端「设置 → 同步 → 局域网直连同步」里开启同步服务，且防火墙允许访问（$raw）")
          }

          // 2. Collect library file names from BOTH local and remote bundles plus local files
          val docNames = mutableSetOf<String>()
          fun collectDocNames(rawBundle: String) {
            if (rawBundle.isBlank()) return
            try {
              val bObj = JSONObject(rawBundle)
              val docsArr = bObj.optJSONArray("documents") ?: org.json.JSONArray()
              for (i in 0 until docsArr.length()) {
                val d = docsArr.getJSONObject(i)
                if (!d.isNull("deletedAt") && d.optString("deletedAt").isNotEmpty()) continue
                val fname = d.optString("libraryFileName", "")
                if (fname.isNotEmpty() && !fname.contains("/") && !fname.contains("\\") && !fname.contains("..")) {
                  docNames.add(fname)
                }
              }
            } catch (_: Exception) {
            }
          }
          collectDocNames(localBundleJson)
          collectDocNames(remoteBundleToMerge)

          val libDir = File(filesDir.parentFile ?: filesDir, "library")
          if (!libDir.exists()) libDir.mkdirs()
          // Also include every actual file sitting in local filesDir/library
          libDir.listFiles()?.forEach { f ->
            if (f.isFile && !f.name.startsWith(".")) {
              docNames.add(f.name)
            }
          }

          // 3. Stream-sync library PDFs / ebooks / attachments (64KB buffer, atomic .part writes)
          // v2.3.0：仅文字同步（syncAttachments = false）时整段跳过，只统计会跳过多少本用于回执文案。
          if (syncAttachments) {
            for (fname in docNames) {
              val encodedName = java.net.URLEncoder.encode(fname, "UTF-8").replace("+", "%20")
              val remoteUrl = "$cleanBase/noteforge/library/$encodedName"
              val localFile = File(libDir, fname)

              if (localFile.exists() && localFile.isFile) {
                // HEAD first: missing remotely -> upload local; same size -> up to date;
                // different size -> PC is the source of truth, pull the PC copy atomically.
                val (headCode, remoteLen) = headRemote(remoteUrl)
                if (headCode in 200..299) {
                  if (remoteLen >= 0 && remoteLen != localFile.length()) {
                    if (downloadToFile(remoteUrl, localFile, "附件 $fname")) downloadedDocs += 1
                  }
                } else if (headCode == 404) {
                  uploadLocalFile(remoteUrl, localFile, "上传附件 $fname")
                  uploadedDocs += 1
                } else {
                  throw IllegalStateException("检查附件 $fname 失败：${httpHint(headCode)}")
                }
              } else {
                if (downloadToFile(remoteUrl, localFile, "附件 $fname")) downloadedDocs += 1
              }
            }
          } else {
            skippedDocs = docNames.size
          }

          // 3.5 Harness task screenshots (<data_dir>/clips, relayed via /harness-captures/)
          val captureNames = mutableSetOf<String>()
          fun collectCaptures(rawBundle: String) {
            if (rawBundle.isBlank()) return
            try {
              val bObj = JSONObject(rawBundle)
              val arr = bObj.optJSONArray("harnessTasks") ?: org.json.JSONArray()
              for (i in 0 until arr.length()) {
                val t = arr.getJSONObject(i)
                var name = t.optString("captureFileName", "")
                if (name.isEmpty() || name == "null") {
                  val cp = t.optString("capturePath", "")
                  if (cp.isNotEmpty() && cp != "null") {
                    name = cp.substringAfterLast('/').substringAfterLast('\\')
                  }
                }
                if (name.endsWith(".png") && !name.contains("/") && !name.contains("\\") && !name.contains("..") && !name.startsWith(".")) {
                  captureNames.add(name)
                }
              }
            } catch (_: Exception) {
            }
          }
          collectCaptures(localBundleJson)
          collectCaptures(remoteBundleToMerge)
          if (captureNames.isNotEmpty()) {
            val clipsDir = File(filesDir.parentFile ?: filesDir, "clips")
            if (!clipsDir.exists()) clipsDir.mkdirs()
            for (cname in captureNames) {
              val encodedCap = java.net.URLEncoder.encode(cname, "UTF-8").replace("+", "%20")
              val remoteCapUrl = "$cleanBase/noteforge/harness-captures/$encodedCap"
              val localCap = File(clipsDir, cname)
              if (localCap.exists() && localCap.isFile) {
                val (headCode, remoteLen) = headRemote(remoteCapUrl)
                if (headCode in 200..299) {
                  if (remoteLen >= 0 && remoteLen != localCap.length()) {
                    if (downloadToFile(remoteCapUrl, localCap, "任务截图 $cname")) captureDownloaded += 1
                  }
                } else if (headCode == 404) {
                  uploadLocalFile(remoteCapUrl, localCap, "上传任务截图 $cname")
                  captureUploaded += 1
                }
              } else {
                if (downloadToFile(remoteCapUrl, localCap, "任务截图 $cname")) captureDownloaded += 1
              }
            }
          }

          // 3.6 Reader screenshot clips (noteforge-clip:// filenames stored in <data_dir>/clips).
          // PC builds serve the same clips/ directory under both /noteforge/harness-captures/<name>
          // (always present, keeps older PC builds working) and /noteforge/clips/<name>.
          // Collect references from both bundles' notes/excerpts plus local clips/clip-*.png.
          fun isSafeClipName(name: String): Boolean {
            if (!name.startsWith("clip-") || !name.endsWith(".png") || name.length > 80 || name.contains("..")) return false
            return name.all { c -> (c in 'a'..'z') || (c in 'A'..'Z') || (c in '0'..'9') || c == '.' || c == '-' || c == '_' }
          }
          val clipNames = mutableSetOf<String>()
          fun collectClipRefs(rawBundle: String) {
            if (rawBundle.isBlank()) return
            try {
              val bObj = JSONObject(rawBundle)
              val notesArr = bObj.optJSONArray("notes") ?: org.json.JSONArray()
              for (i in 0 until notesArr.length()) {
                val n = notesArr.getJSONObject(i)
                if (!n.isNull("deletedAt")) continue
                val md = n.optString("contentMd", "")
                if (md.isEmpty()) continue
                var idx = md.indexOf("noteforge-clip://")
                while (idx >= 0) {
                  val rest = md.substring(idx + "noteforge-clip://".length)
                  var end = 0
                  while (end < rest.length) {
                    val c = rest[end]
                    if (!((c in 'a'..'z') || (c in 'A'..'Z') || (c in '0'..'9') || c == '.' || c == '-' || c == '_')) break
                    end += 1
                  }
                  val rawName = rest.substring(0, end)
                  if (isSafeClipName(rawName)) clipNames.add(rawName)
                  idx = md.indexOf("noteforge-clip://", idx + 1)
                }
              }
              val exArr = bObj.optJSONArray("excerpts") ?: org.json.JSONArray()
              for (i in 0 until exArr.length()) {
                val e = exArr.getJSONObject(i)
                if (!e.isNull("deletedAt")) continue
                val ip = e.optString("imagePath", "")
                if (ip.isEmpty() || ip == "null") continue
                val base = ip.substringAfterLast('/').substringAfterLast('\\').substringBefore('?').substringBefore('#')
                if (isSafeClipName(base)) clipNames.add(base)
              }
            } catch (_: Exception) {
            }
          }
          collectClipRefs(localBundleJson)
          collectClipRefs(remoteBundleToMerge)
          val readerClipsDir = File(filesDir.parentFile ?: filesDir, "clips")
          if (!readerClipsDir.exists()) readerClipsDir.mkdirs()
          readerClipsDir.listFiles()?.forEach { f ->
            if (f.isFile && isSafeClipName(f.name)) clipNames.add(f.name)
          }
          for (clipName in clipNames) {
            try {
              val encodedClip = java.net.URLEncoder.encode(clipName, "UTF-8").replace("+", "%20")
              val remoteClipUrl = "$cleanBase/noteforge/harness-captures/$encodedClip"
              val localClip = File(readerClipsDir, clipName)
              if (localClip.exists() && localClip.isFile) {
                val (headCode, remoteLen) = headRemote(remoteClipUrl)
                if (headCode in 200..299) {
                  if (remoteLen >= 0 && remoteLen != localClip.length()) {
                    if (downloadToFile(remoteClipUrl, localClip, "截图 $clipName")) clipDownloaded += 1
                  }
                } else if (headCode == 404) {
                  uploadLocalFile(remoteClipUrl, localClip, "上传截图 $clipName")
                  clipUploaded += 1
                }
              } else {
                // Missing locally: download if the PC has it (404 on older PC builds is ignored).
                if (downloadToFile(remoteClipUrl, localClip, "截图 $clipName")) clipDownloaded += 1
              }
            } catch (_: Exception) {
              // Reader screenshots are best-effort; never abort the whole sync over one clip.
            }
          }

          // 4. Bidirectional native ink JSON sync (mtimeMs comparison)
          val inkDir = File(filesDir.parentFile ?: filesDir, "noteforge_ink")
          if (!inkDir.exists()) inkDir.mkdirs()
          val remoteMap = mutableMapOf<String, Long>()
          val idxConn = (URL("$cleanBase/noteforge/ink/_index.json").openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 6000
            readTimeout = 10000
            applyAuth(this, auth)
          }
          val idxCode = idxConn.responseCode
          if (idxCode in 200..299) {
            val body = idxConn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            val arr = JSONObject(body).optJSONArray("files") ?: org.json.JSONArray()
            for (i in 0 until arr.length()) {
              val item = arr.getJSONObject(i)
              val name = item.optString("name", "")
              if (name.endsWith(".json") && !name.contains("/") && !name.contains("..")) {
                remoteMap[name] = item.optLong("mtimeMs", 0L)
              }
            }
          } else if (idxCode != 404) {
            idxConn.disconnect()
            throw IllegalStateException("读取手写索引失败：${httpHint(idxCode)}")
          }
          idxConn.disconnect()

          val localMap = mutableMapOf<String, File>()
          inkDir.listFiles()?.forEach { f ->
            if (f.isFile && f.name.endsWith(".json")) {
              localMap[f.name] = f
            }
          }
          for ((name, file) in localMap) {
            val remoteMtime = remoteMap[name] ?: -1L
            if (remoteMtime < 0 || file.lastModified() > remoteMtime + 2000L) {
              val putConn = (URL("$cleanBase/noteforge/ink/$name").openConnection() as HttpURLConnection).apply {
                requestMethod = "PUT"
                doOutput = true
                connectTimeout = 6000
                readTimeout = 15000
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                applyAuth(this, auth)
              }
              file.inputStream().use { input ->
                putConn.outputStream.use { output -> input.copyTo(output, 64 * 1024) }
              }
              val putCode = putConn.responseCode
              putConn.disconnect()
              ensureOk(putCode, "上传手写笔迹 $name")
              uploadedInk += 1
            }
          }
          for ((name, remoteMtime) in remoteMap) {
            val localFile = localMap[name]
            if (localFile == null || remoteMtime > localFile.lastModified() + 2000L) {
              val encodedName = java.net.URLEncoder.encode(name, "UTF-8").replace("+", "%20")
              val dest = File(inkDir, name)
              if (downloadToFile("$cleanBase/noteforge/ink/$encodedName", dest, "手写笔迹 $name")) {
                if (remoteMtime > 0) dest.setLastModified(remoteMtime)
                downloadedInk += 1
              }
            }
          }

          // 5. Upload local sync-bundle.json LAST so files/metadata already exist on the PC when it merges
          if (localBundleJson.isNotBlank()) {
            val putBundle = (URL("$cleanBase/noteforge/sync-bundle.json").openConnection() as HttpURLConnection).apply {
              requestMethod = "PUT"
              doOutput = true
              connectTimeout = 6000
              readTimeout = 20000
              setRequestProperty("Content-Type", "application/json; charset=utf-8")
              applyAuth(this, auth)
            }
            putBundle.outputStream.use { it.write(localBundleJson.toByteArray(Charsets.UTF_8)) }
            val putCode = putBundle.responseCode
            putBundle.disconnect()
            ensureOk(putCode, "上传同步数据")
          }

          val okPayload = JSONObject().apply {
            put("ok", true)
            put("uploaded", uploadedInk)
            put("downloaded", downloadedInk)
            put("uploadedDocs", uploadedDocs)
            put("downloadedDocs", downloadedDocs)
            put("skippedDocs", skippedDocs)
            put("captureUploaded", captureUploaded)
            put("captureDownloaded", captureDownloaded)
            put("clipUploaded", clipUploaded)
            put("clipDownloaded", clipDownloaded)
            put("remoteBundle", remoteBundleToMerge)
          }
          notifyJsInkSynced(okPayload)
        } catch (err: Exception) {
          val raw = err.message ?: "同步失败"
          val friendly = if (
            err is java.net.ConnectException ||
            err is java.net.SocketTimeoutException ||
            err is java.net.UnknownHostException ||
            err is java.net.NoRouteToHostException ||
            raw.contains("timeout", ignoreCase = true) ||
            raw.contains("refused", ignoreCase = true)
          ) {
            "无法连接电脑端同步服务：请确认两台设备在同一 Wi-Fi、电脑端 NoteForge 正在运行且防火墙允许访问（$raw）"
          } else {
            raw
          }
          val errPayload = JSONObject().apply {
            put("ok", false)
            put("error", friendly)
          }
          notifyJsInkSynced(errPayload)
        } finally {
          syncBusy.set(false)
        }
      }.start()
    }

    @JavascriptInterface
    fun syncNativeInk(baseUrl: String) {
      syncNativeAll(baseUrl, "", "", "", true)
    }

    /**
     * Render & cache page 0 of a local PDF as a small JPEG data URL for the TouchNotes shelf cover.
     * Uses a fixed 3:4 (portrait, same as the shelf card) white canvas with the page
     * fitted inside, aligned with the desktop cover renderer: landscape / odd-sized
     * first pages are never cropped to a blank strip by the card's `object-cover`.
     */
    @JavascriptInterface
    fun getPdfThumbnail(filePath: String): String {
      return try {
        val src = File(filePath)
        if (!src.exists()) return ""
        val thumbDir = File(filesDir, "pdf_thumbs")
        if (!thumbDir.exists()) thumbDir.mkdirs()
        // _v2 busts thumbnails cached before the 3:4 letterbox fix.
        val key = "${src.name.hashCode()}_${src.length()}_v2"
        val cacheFile = File(thumbDir, "$key.jpg")
        val bytes = if (cacheFile.exists() && cacheFile.length() > 0) {
          cacheFile.readBytes()
        } else {
          val fd = ParcelFileDescriptor.open(src, ParcelFileDescriptor.MODE_READ_ONLY)
          fd.use { pfd ->
            PdfRenderer(pfd).use { renderer ->
              if (renderer.pageCount <= 0) return ""
              renderer.openPage(0).use { page ->
                val coverW = 240
                val coverH = 320
                val pw = page.width.coerceAtLeast(1)
                val ph = page.height.coerceAtLeast(1)
                val fit = minOf(coverW.toFloat() / pw.toFloat(), coverH.toFloat() / ph.toFloat())
                val drawW = maxOf(1, (pw * fit).toInt())
                val drawH = maxOf(1, (ph * fit).toInt())
                val pageBmp = Bitmap.createBitmap(drawW, drawH, Bitmap.Config.ARGB_8888)
                pageBmp.eraseColor(Color.WHITE)
                page.render(pageBmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                val cover = Bitmap.createBitmap(coverW, coverH, Bitmap.Config.ARGB_8888)
                cover.eraseColor(Color.WHITE)
                val canvas = Canvas(cover)
                canvas.drawBitmap(pageBmp, (coverW - drawW) / 2f, 0f, null)
                pageBmp.recycle()
                val out = ByteArrayOutputStream()
                cover.compress(Bitmap.CompressFormat.JPEG, 78, out)
                cover.recycle()
                val raw = out.toByteArray()
                cacheFile.writeBytes(raw)
                raw
              }
            }
          }
        }
        "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
      } catch (_: Exception) {
        ""
      }
    }

    /**
     * Native Android SAF file picker + streaming copy (64KB buffer).
     * Bypasses WebView's 32MB JSON IPC limit so 500MB+ PDFs import instantaneously with zero OOM.
     */
    @JavascriptInterface
    fun pickAndImportFile(courseId: String) {
      runOnUiThread {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          type = "*/*"
          putExtra(
            Intent.EXTRA_MIME_TYPES,
            arrayOf(
              "application/pdf",
              "application/epub+zip",
              "text/plain",
              "text/markdown",
              "image/*",
            ),
          )
        }
        launchActivityForResult(intent) { result ->
          if (result?.resultCode != Activity.RESULT_OK) return@launchActivityForResult
          val uri = result.data?.data ?: return@launchActivityForResult
          Thread {
            importUriToLibrary(courseId, uri)
          }.start()
        }
      }
    }

    /**
     * v2.3.0 手机版「拍题」：拍照 / 从相册选图 → 缩放成最长边 ≤1600px 的 PNG，存进 <data_dir>/clips/clip-question-*.png，
     * 再通过 window.__onNativeQuestionCaptured({ok,fileName,path,width,height}) 回调页面，
     * 由页面前端继续（v2.5.0：先在页面里极速框选裁剪 → 调 cropQuestionImage 重新落盘）→ 后台 OCR → 建 Harness 任务 → 直投云端 MCP 队列。
     * source: "camera" 走系统相机（FileProvider 输出到 cacheDir，不需要 CAMERA 权限）；其它值走系统相册。
     */
    @JavascriptInterface
    fun pickQuestionImage(source: String) {
      runOnUiThread {
        try {
          if (source == "camera") {
            val cacheDir = File(cacheDir, "question-capture").apply { if (!exists()) mkdirs() }
            val shot = File(cacheDir, "question-${System.currentTimeMillis()}.jpg")
            pendingQuestionCameraFile = shot
            val uri = androidx.core.content.FileProvider.getUriForFile(
              this@MainActivity,
              "${packageName}.fileprovider",
              shot,
            )
            val intent = Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE).apply {
              putExtra(android.provider.MediaStore.EXTRA_OUTPUT, uri)
              addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            launchActivityForResult(intent) { result ->
              val file = pendingQuestionCameraFile
              pendingQuestionCameraFile = null
              if (result?.resultCode != Activity.RESULT_OK || file == null || !file.isFile || file.length() <= 0L) {
                file?.delete()
                notifyJsQuestionCaptured(
                  JSONObject().apply {
                    put("ok", false)
                    put("cancelled", true)
                  },
                )
                return@launchActivityForResult
              }
              Thread { saveQuestionImageFromFile(file) }.start()
            }
          } else {
            val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
              addCategory(Intent.CATEGORY_OPENABLE)
              type = "image/*"
            }
            launchActivityForResult(intent) { result ->
              val uri = result?.data?.data
              if (result?.resultCode != Activity.RESULT_OK || uri == null) {
                notifyJsQuestionCaptured(
                  JSONObject().apply {
                    put("ok", false)
                    put("cancelled", true)
                  },
                )
                return@launchActivityForResult
              }
              Thread { saveQuestionImageFromUri(uri) }.start()
            }
          }
        } catch (err: Exception) {
          notifyJsQuestionCaptured(
            JSONObject().apply {
              put("ok", false)
              put("error", err.message ?: "无法打开相机 / 相册")
            },
          )
        }
      }
    }

    /**
     * v2.5.0 手机版「极速框选裁剪」：按归一化裁剪矩形（left/top/right/bottom ∈ 0..1）裁剪刚拍的图片，
     * 重新缩放落盘成新的 clips/clip-question-*.png（并删掉未裁剪的临时原图），
     * 再通过 window.__onNativeQuestionCropped({ok,fileName,path,width,height}) 回调页面。
     */
    @JavascriptInterface
    fun cropQuestionImage(fileName: String, left: Double, top: Double, right: Double, bottom: Double) {
      Thread {
        try {
          val safeName = File(fileName).name
          if (safeName.isEmpty() || safeName != fileName) {
            throw IllegalArgumentException("无效的拍题图片名")
          }
          val clipsDir = File(filesDir.parentFile ?: filesDir, "clips")
          val sourceFile = File(clipsDir, safeName)
          if (!sourceFile.isFile) throw IllegalArgumentException("找不到拍题图片：$safeName")
          val origin = BitmapFactory.decodeFile(sourceFile.absolutePath)
            ?: throw IllegalArgumentException("无法读取拍题图片：$safeName")
          val w = origin.width
          val h = origin.height
          val x = (left.coerceIn(0.0, 1.0) * w).toInt().coerceIn(0, maxOf(0, w - 1))
          val y = (top.coerceIn(0.0, 1.0) * h).toInt().coerceIn(0, maxOf(0, h - 1))
          val cropW = ((right.coerceIn(0.0, 1.0) * w).toInt() - x).coerceIn(1, w - x)
          val cropH = ((bottom.coerceIn(0.0, 1.0) * h).toInt() - y).coerceIn(1, h - y)
          val cropped = Bitmap.createBitmap(origin, x, y, cropW, cropH)
          val payload = persistQuestionBitmap(cropped)
          if (cropped !== origin && !origin.isRecycled) origin.recycle()
          if (payload.optBoolean("ok")) sourceFile.delete()
          notifyJsQuestionCropped(payload)
        } catch (err: Exception) {
          notifyJsQuestionCropped(
            JSONObject().apply {
              put("ok", false)
              put("error", err.message ?: "裁剪失败，请重试")
            },
          )
        }
      }.start()
    }

    /** Offline on-device Chinese + English OCR via bundled ML Kit model. */
    @JavascriptInterface
    fun isOcrAvailable(): Boolean = true

    @JavascriptInterface
    fun ocrImageBase64(requestId: String, pngBase64: String) {
      Thread {
        try {
          val clean = pngBase64.substringAfter("base64,", pngBase64).trim()
          val bytes = Base64.decode(clean, Base64.DEFAULT)
          val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            ?: throw IllegalArgumentException("无法解码图片数据")
          runMlKitOcr(requestId, bmp)
        } catch (err: Exception) {
          notifyJsOcrResult(
            requestId,
            JSONObject().apply {
              put("ok", false)
              put("error", err.message ?: "OCR 识别失败")
            },
          )
        }
      }.start()
    }

    @JavascriptInterface
    fun ocrImageFile(requestId: String, filePath: String) {
      Thread {
        try {
          val file = File(filePath)
          if (!file.isFile) throw IllegalArgumentException("找不到截图文件：$filePath")
          val bmp = BitmapFactory.decodeFile(file.absolutePath)
            ?: throw IllegalArgumentException("无法读取图片：$filePath")
          runMlKitOcr(requestId, bmp)
        } catch (err: Exception) {
          notifyJsOcrResult(
            requestId,
            JSONObject().apply {
              put("ok", false)
              put("error", err.message ?: "OCR 识别失败")
            },
          )
        }
      }.start()
    }

    /** Native Android PrintManager integration (handles Print / Save as PDF). */
    @JavascriptInterface
    fun printCurrentPage(jobName: String): Boolean {
      val webView = bridgeWebView ?: return false
      val cleanName = jobName.trim().ifBlank { "NoteForge-导出" }
      runOnUiThread {
        try {
          val printManager = getSystemService(Context.PRINT_SERVICE) as? PrintManager ?: return@runOnUiThread
          val adapter = webView.createPrintDocumentAdapter(cleanName)
          printManager.print(cleanName, adapter, PrintAttributes.Builder().build())
        } catch (_: Exception) {
        }
      }
      return true
    }

    /** Native SAF file save for Blob exports (Obsidian ZIP, Anki CSV, Markdown, JSON). */
    @JavascriptInterface
    fun saveExportFile(requestId: String, filename: String, mimeType: String, base64Data: String) {
      runOnUiThread {
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          type = mimeType.ifBlank { "application/octet-stream" }
          putExtra(Intent.EXTRA_TITLE, filename.ifBlank { "noteforge-export.bin" })
        }
        launchActivityForResult(intent) { result ->
          if (result?.resultCode != Activity.RESULT_OK) {
            notifyJsFileSaved(
              requestId,
              JSONObject().apply {
                put("ok", false)
                put("cancelled", true)
              },
            )
            return@launchActivityForResult
          }
          val uri = result.data?.data
          if (uri == null) {
            notifyJsFileSaved(
              requestId,
              JSONObject().apply {
                put("ok", false)
                put("error", "未获取到目标保存路径")
              },
            )
            return@launchActivityForResult
          }
          Thread {
            try {
              val bytes = Base64.decode(base64Data, Base64.DEFAULT)
              contentResolver.openOutputStream(uri)?.use { out ->
                out.write(bytes)
                out.flush()
              } ?: throw IllegalStateException("无法打开目标文件写入流")
              notifyJsFileSaved(
                requestId,
                JSONObject().apply {
                  put("ok", true)
                  put("filename", queryDisplayName(uri))
                },
              )
            } catch (err: Exception) {
              notifyJsFileSaved(
                requestId,
                JSONObject().apply {
                  put("ok", false)
                  put("error", err.message ?: "保存文件失败")
                },
              )
            }
          }.start()
        }
      }
    }

    /** Native SAF directory tree picker for recursive Markdown folder import. */
    @JavascriptInterface
    fun pickMarkdownFolder(requestId: String) {
      runOnUiThread {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
        launchActivityForResult(intent) { result ->
          if (result?.resultCode != Activity.RESULT_OK) {
            notifyJsFolderPicked(
              requestId,
              JSONObject().apply {
                put("ok", false)
                put("cancelled", true)
              },
            )
            return@launchActivityForResult
          }
          val treeUri = result.data?.data
          if (treeUri == null) {
            notifyJsFolderPicked(
              requestId,
              JSONObject().apply {
                put("ok", false)
                put("error", "未选择文件夹")
              },
            )
            return@launchActivityForResult
          }
          Thread {
            try {
              val filesArr = JSONArray()
              val rootDocId = DocumentsContract.getTreeDocumentId(treeUri)
              collectMarkdownTree(treeUri, rootDocId, "", filesArr, maxFiles = 400)
              notifyJsFolderPicked(
                requestId,
                JSONObject().apply {
                  put("ok", true)
                  put("files", filesArr)
                },
              )
            } catch (err: Exception) {
              notifyJsFolderPicked(
                requestId,
                JSONObject().apply {
                  put("ok", false)
                  put("error", err.message ?: "读取文件夹失败")
                },
              )
            }
          }.start()
        }
      }
    }

    /** Offline native Android TextToSpeech bridge (replaces missing WebView speechSynthesis). */
    @JavascriptInterface
    fun isTtsAvailable(): Boolean = true

    @JavascriptInterface
    fun isTtsSpeaking(): Boolean =
      pendingTts != null || try {
        ttsEngine?.isSpeaking == true
      } catch (_: Exception) {
        false
      }

    @JavascriptInterface
    fun speakText(text: String, lang: String, rate: Float): Boolean {
      val clean = text.trim()
      if (clean.isEmpty()) return false
      runOnUiThread {
        ensureTtsAndSpeak(clean, lang, rate)
      }
      return true
    }

    @JavascriptInterface
    fun stopTts() {
      runOnUiThread {
        pendingTts = null
        try {
          ttsEngine?.stop()
        } catch (_: Exception) {
        }
      }
    }
  }

  private fun queryDisplayName(uri: Uri): String {
    contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
      if (c.moveToFirst()) {
        val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        if (idx >= 0) {
          val name = c.getString(idx)
          if (!name.isNullOrBlank()) return name
        }
      }
    }
    return "导入文档_${System.currentTimeMillis()}.pdf"
  }

  private fun importUriToLibrary(courseId: String, uri: Uri) {
    try {
      val displayName = queryDisplayName(uri)
      val safeName = displayName.replace(Regex("[\\\\/:*?\"<>|]"), "_")
      val ext = safeName.substringAfterLast('.', "").lowercase()
      val fileType = when (ext) {
        "pdf" -> "pdf"
        "epub" -> "epub"
        "md", "markdown" -> "markdown"
        else -> "other"
      }
      val title = safeName.substringBeforeLast('.', safeName).ifBlank { safeName }

      val libDir = File(filesDir.parentFile ?: filesDir, "library")
      if (!libDir.exists()) libDir.mkdirs()
      val destFile = File(libDir, "${UUID.randomUUID()}_$safeName")

      contentResolver.openInputStream(uri)?.use { input ->
        destFile.outputStream().use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            val read = input.read(buffer)
            if (read <= 0) break
            output.write(buffer, 0, read)
          }
          output.flush()
        }
      } ?: throw IllegalStateException("无法读取所选文件流")

      val payload = JSONObject().apply {
        put("courseId", courseId)
        put("title", title)
        put("filePath", destFile.absolutePath)
        put("fileType", fileType)
        put("fileName", displayName)
      }
      notifyJsImported(payload)
    } catch (err: Exception) {
      val payload = JSONObject().apply {
        put("error", err.message ?: "导入大文件失败")
      }
      notifyJsImported(payload)
    }
  }

  private fun notifyJsInkSynced(payload: JSONObject) {
    val quoted = JSONObject.quote(payload.toString())
    runOnUiThread {
      bridgeWebView?.evaluateJavascript(
        "window.__onNativeInkSynced && window.__onNativeInkSynced($quoted);",
        null,
      )
    }
  }

  private fun notifyJsImported(payload: JSONObject) {
    val quoted = JSONObject.quote(payload.toString())
    runOnUiThread {
      bridgeWebView?.evaluateJavascript(
        "window.__onNativeFileImported && window.__onNativeFileImported($quoted);",
        null,
      )
    }
  }

  private fun notifyJsQuestionCaptured(payload: JSONObject) {
    val quoted = JSONObject.quote(payload.toString())
    runOnUiThread {
      bridgeWebView?.evaluateJavascript(
        "window.__onNativeQuestionCaptured && window.__onNativeQuestionCaptured($quoted);",
        null,
      )
    }
  }

  private fun notifyJsQuestionCropped(payload: JSONObject) {
    val quoted = JSONObject.quote(payload.toString())
    runOnUiThread {
      bridgeWebView?.evaluateJavascript(
        "window.__onNativeQuestionCropped && window.__onNativeQuestionCropped($quoted);",
        null,
      )
    }
  }

  /** 拍题（相机）：读取 cacheDir 里的原图 → 落盘 PNG → 回调页面，成功后删掉临时原图。 */
  private fun saveQuestionImageFromFile(source: File) {
    try {
      val bmp = BitmapFactory.decodeFile(source.absolutePath)
        ?: throw IllegalArgumentException("无法读取刚拍的照片")
      val payload = persistQuestionBitmap(bmp)
      source.delete()
      notifyJsQuestionCaptured(payload)
    } catch (err: Exception) {
      source.delete()
      notifyJsQuestionCaptured(
        JSONObject().apply {
          put("ok", false)
          put("error", err.message ?: "保存拍题图片失败")
        },
      )
    }
  }

  /** 拍题（相册）：从 SAF Uri 解码 → 落盘 PNG → 回调页面。 */
  private fun saveQuestionImageFromUri(uri: Uri) {
    try {
      val bmp = contentResolver.openInputStream(uri)?.use { input ->
        BitmapFactory.decodeStream(input)
      } ?: throw IllegalArgumentException("无法读取所选图片")
      notifyJsQuestionCaptured(persistQuestionBitmap(bmp))
    } catch (err: Exception) {
      notifyJsQuestionCaptured(
        JSONObject().apply {
          put("ok", false)
          put("error", err.message ?: "保存拍题图片失败")
        },
      )
    }
  }

  /** 把拍题位图缩放到最长边 ≤1600px 后存成 clips/clip-question-<ts>.png（与阅读器截图同一个目录与命名规则）。 */
  private fun persistQuestionBitmap(source: Bitmap): JSONObject {
    val maxSide = 1600
    val longest = maxOf(source.width, source.height).coerceAtLeast(1)
    val scale = minOf(1f, maxSide.toFloat() / longest.toFloat())
    val outW = (source.width * scale).toInt().coerceAtLeast(1)
    val outH = (source.height * scale).toInt().coerceAtLeast(1)
    val scaled = if (scale < 1f) Bitmap.createScaledBitmap(source, outW, outH, true) else source
    try {
      val clipsDir = File(filesDir.parentFile ?: filesDir, "clips")
      if (!clipsDir.exists()) clipsDir.mkdirs()
      val safeName = "clip-question-${System.currentTimeMillis()}.png"
      val dest = File(clipsDir, safeName)
      val bytes = ByteArrayOutputStream()
      if (!scaled.compress(Bitmap.CompressFormat.PNG, 100, bytes)) {
        throw IllegalArgumentException("图片编码失败")
      }
      dest.writeBytes(bytes.toByteArray())
      return JSONObject().apply {
        put("ok", true)
        put("fileName", safeName)
        put("path", dest.absolutePath)
        put("width", outW)
        put("height", outH)
      }
    } finally {
      if (scaled !== source && !scaled.isRecycled) scaled.recycle()
      if (!source.isRecycled) source.recycle()
    }
  }

  /**
   * 发布包 R8 瘦身后的真机自检入口：
   * `adb shell am start -n com.noteforge.zhishu/.MainActivity --ez noteforge_ocr_selftest true`
   * 直接走 ML Kit 中文识别器识别一张内置中文位图，并通过 logcat 输出
   * `NoteForgeOcrSelfTest` 标记，便于构建脚本验证无 ClassNotFoundException /
   * UnsatisfiedLinkError。正常启动不带该 extra，不会执行。
   */
  private fun maybeRunOcrSelfTest() {
    if (intent?.getBooleanExtra("noteforge_ocr_selftest", false) != true) return
    val recognizer = TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build())
    Thread {
      var bmp: Bitmap? = null
      try {
        val width = 720
        val height = 180
        val created = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        bmp = created
        val canvas = Canvas(created)
        canvas.drawColor(Color.WHITE)
        val paint = android.graphics.Paint().apply {
          color = Color.BLACK
          textSize = 72f
          isAntiAlias = true
          typeface = android.graphics.Typeface.DEFAULT_BOLD
        }
        canvas.drawText("中文识别测试 123", 24f, 120f, paint)
        recognizer.process(InputImage.fromBitmap(created, 0))
          .addOnSuccessListener { visionText ->
            val text = visionText.text.trim().replace("\n", " ")
            android.util.Log.i("NoteForgeOcrSelfTest", "ok=true text=$text")
            try { recognizer.close() } catch (_: Exception) {}
            if (!created.isRecycled) created.recycle()
          }
          .addOnFailureListener { err ->
            android.util.Log.e(
              "NoteForgeOcrSelfTest",
              "ok=false error=${err.javaClass.name}: ${err.message}",
            )
            try { recognizer.close() } catch (_: Exception) {}
            if (!created.isRecycled) created.recycle()
          }
      } catch (t: Throwable) {
        android.util.Log.e(
          "NoteForgeOcrSelfTest",
          "ok=false error=${t.javaClass.name}: ${t.message}",
        )
        try { recognizer.close() } catch (_: Exception) {}
        if (bmp != null && !bmp.isRecycled) bmp.recycle()
      }
    }.start()
  }

  private fun runMlKitOcr(requestId: String, bmp: Bitmap) {
    val imgW = bmp.width
    val imgH = bmp.height
    val inputImage = InputImage.fromBitmap(bmp, 0)
    ocrRecognizer.process(inputImage)
      .addOnSuccessListener { visionText ->
        try {
          val linesArr = JSONArray()
          val allLines = ArrayList<String>()
          for (block in visionText.textBlocks) {
            for (line in block.lines) {
              val lineText = line.text.trim()
              if (lineText.isEmpty()) continue
              allLines.add(lineText)
              val wordsArr = JSONArray()
              for (elem in line.elements) {
                val box = elem.boundingBox ?: continue
                val et = elem.text.trim()
                if (et.isEmpty()) continue
                wordsArr.put(
                  JSONObject().apply {
                    put("text", et)
                    put("x", box.left.toDouble())
                    put("y", box.top.toDouble())
                    put("w", box.width().coerceAtLeast(1).toDouble())
                    put("h", box.height().coerceAtLeast(1).toDouble())
                  },
                )
              }
              if (wordsArr.length() == 0) {
                val box = line.boundingBox
                if (box != null) {
                  wordsArr.put(
                    JSONObject().apply {
                      put("text", lineText)
                      put("x", box.left.toDouble())
                      put("y", box.top.toDouble())
                      put("w", box.width().coerceAtLeast(1).toDouble())
                      put("h", box.height().coerceAtLeast(1).toDouble())
                    },
                  )
                }
              }
              if (wordsArr.length() > 0) {
                linesArr.put(
                  JSONObject().apply {
                    put("text", lineText)
                    put("words", wordsArr)
                  },
                )
              }
            }
          }
          notifyJsOcrResult(
            requestId,
            JSONObject().apply {
              put("ok", true)
              put("width", imgW)
              put("height", imgH)
              put("text", allLines.joinToString("\n"))
              put("lines", linesArr)
            },
          )
        } finally {
          if (!bmp.isRecycled) bmp.recycle()
        }
      }
      .addOnFailureListener { err ->
        if (!bmp.isRecycled) bmp.recycle()
        notifyJsOcrResult(
          requestId,
          JSONObject().apply {
            put("ok", false)
            put("error", err.message ?: "Android 离线 OCR 识别失败")
          },
        )
      }
  }

  private fun collectMarkdownTree(
    treeUri: Uri,
    parentDocId: String,
    prefix: String,
    out: JSONArray,
    maxFiles: Int,
  ) {
    if (out.length() >= maxFiles) return
    val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
    val projection = arrayOf(
      DocumentsContract.Document.COLUMN_DOCUMENT_ID,
      DocumentsContract.Document.COLUMN_DISPLAY_NAME,
      DocumentsContract.Document.COLUMN_MIME_TYPE,
      DocumentsContract.Document.COLUMN_SIZE,
    )
    contentResolver.query(childrenUri, projection, null, null, null)?.use { cursor ->
      val idIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
      val nameIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
      val mimeIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
      val sizeIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
      while (cursor.moveToNext() && out.length() < maxFiles) {
        val childId = if (idIdx >= 0) cursor.getString(idIdx) else continue
        val name = (if (nameIdx >= 0) cursor.getString(nameIdx) else null) ?: continue
        val mime = (if (mimeIdx >= 0) cursor.getString(mimeIdx) else null) ?: ""
        val size = if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) cursor.getLong(sizeIdx) else 0L
        val relPath = if (prefix.isEmpty()) name else "$prefix/$name"
        if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
          if (!name.startsWith(".")) {
            collectMarkdownTree(treeUri, childId, relPath, out, maxFiles)
          }
          continue
        }
        val lower = name.lowercase(Locale.ROOT)
        if (!lower.endsWith(".md") && !lower.endsWith(".markdown")) continue
        if (size > 2L * 1024L * 1024L) continue
        val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childId)
        try {
          val text = contentResolver.openInputStream(docUri)?.use { input ->
            input.bufferedReader(Charsets.UTF_8).readText()
          } ?: continue
          out.put(
            JSONObject().apply {
              put("name", relPath)
              put("content", text)
            },
          )
        } catch (_: Exception) {
        }
      }
    }
  }

  private fun ensureTtsAndSpeak(text: String, lang: String, rate: Float) {
    if (ttsEngine == null) {
      pendingTts = Triple(text, lang, rate)
      ttsEngine = TextToSpeech(this) { status ->
        if (status == TextToSpeech.SUCCESS) {
          ttsReady = true
          val queued = pendingTts
          pendingTts = null
          if (queued != null) {
            runOnUiThread { speakWithReadyTts(queued.first, queued.second, queued.third) }
          }
        }
      }
      return
    }
    if (!ttsReady) {
      pendingTts = Triple(text, lang, rate)
      return
    }
    speakWithReadyTts(text, lang, rate)
  }

  private fun speakWithReadyTts(text: String, lang: String, rate: Float) {
    val engine = ttsEngine ?: return
    try {
      val locale = when {
        lang.startsWith("zh", ignoreCase = true) -> Locale.SIMPLIFIED_CHINESE
        lang.startsWith("en-GB", ignoreCase = true) -> Locale.UK
        lang.startsWith("en", ignoreCase = true) -> Locale.US
        lang.startsWith("ja", ignoreCase = true) -> Locale.JAPAN
        else -> Locale.forLanguageTag(lang.ifBlank { "en-US" })
      }
      val res = engine.setLanguage(locale)
      if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
        engine.language = Locale.US
      }
      engine.setSpeechRate(rate.coerceIn(0.5f, 2.0f))
      engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, "nf-${System.currentTimeMillis()}")
    } catch (_: Exception) {
    }
  }

  private fun notifyJsOcrResult(requestId: String, payload: JSONObject) {
    val qId = JSONObject.quote(requestId)
    val qPayload = JSONObject.quote(payload.toString())
    runOnUiThread {
      bridgeWebView?.evaluateJavascript(
        "window.__onNativeOcrResult && window.__onNativeOcrResult($qId, $qPayload);",
        null,
      )
    }
  }

  private fun notifyJsFileSaved(requestId: String, payload: JSONObject) {
    val qId = JSONObject.quote(requestId)
    val qPayload = JSONObject.quote(payload.toString())
    runOnUiThread {
      bridgeWebView?.evaluateJavascript(
        "window.__onNativeFileSaved && window.__onNativeFileSaved($qId, $qPayload);",
        null,
      )
    }
  }

  private fun notifyJsFolderPicked(requestId: String, payload: JSONObject) {
    val qId = JSONObject.quote(requestId)
    val qPayload = JSONObject.quote(payload.toString())
    runOnUiThread {
      bridgeWebView?.evaluateJavascript(
        "window.__onNativeFolderPicked && window.__onNativeFolderPicked($qId, $qPayload);",
        null,
      )
    }
  }

  private fun notifyJsDiscovered(payload: JSONObject) {
    val quoted = JSONObject.quote(payload.toString())
    runOnUiThread {
      bridgeWebView?.evaluateJavascript(
        "window.__onLanDiscovered && window.__onLanDiscovered($quoted);",
        null,
      )
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    bridgeWebView = webView
    webView.addJavascriptInterface(NativeBridge(), "NoteForgeNative")
  }

  override fun onResume() {
    super.onResume()
    android.os.Handler(mainLooper).postDelayed({
      val prefs = getSharedPreferences("noteforge_harness_bridge", MODE_PRIVATE)
      val raw = prefs.getString("pending_task_json", null)
      if (!raw.isNullOrBlank()) {
        prefs.edit().remove("pending_task_json").apply()
        val quoted = JSONObject.quote(raw)
        bridgeWebView?.evaluateJavascript(
          "if (window.__noteforgeNativeHarnessTask) window.__noteforgeNativeHarnessTask($quoted);",
          null,
        )
      }
      val clipNoteRaw = prefs.getString("pending_clip_note_json", null)
      if (!clipNoteRaw.isNullOrBlank()) {
        prefs.edit().remove("pending_clip_note_json").apply()
        val quotedClip = JSONObject.quote(clipNoteRaw)
        bridgeWebView?.evaluateJavascript(
          "if (window.__noteforgeNativeClipNote) window.__noteforgeNativeClipNote($quotedClip);",
          null,
        )
      }
      // v1.2.0 划词：原生手写页左侧「划词」按钮写下的请求 → 交给前端以划词模式打开 WebView 阅读器。
      // 页面还没注册处理器（如进程被回收后冷启）时先暂存在 window.__pendingNativeOpenSelect。
      val inkPrefs = getSharedPreferences(NativeInkActivity.PREFS_INK, MODE_PRIVATE)
      val selectReaderRaw = inkPrefs.getString(NativeInkActivity.KEY_PENDING_SELECT_READER, null)
      if (!selectReaderRaw.isNullOrBlank()) {
        inkPrefs.edit().remove(NativeInkActivity.KEY_PENDING_SELECT_READER).apply()
        val quotedSelect = JSONObject.quote(selectReaderRaw)
        bridgeWebView?.evaluateJavascript(
          "(function(r){ if (window.__noteforgeNativeOpenSelect) { window.__noteforgeNativeOpenSelect(r); } else { window.__pendingNativeOpenSelect = r; } })($quotedSelect);",
          null,
        )
      }
      // 单写入口：将在原生手写页里用橡皮擦掉的桌面批注 ID 队列交回前端，统一走 Rust delete_annotation 写库。
      val deletedAnnosRaw = inkPrefs.getString("pending_deleted_annotations_json", null)
      if (!deletedAnnosRaw.isNullOrBlank()) {
        inkPrefs.edit().remove("pending_deleted_annotations_json").apply()
        val quotedDel = JSONObject.quote(deletedAnnosRaw)
        bridgeWebView?.evaluateJavascript(
          "(function(r){ if (window.__noteforgeNativeDeleteAnnotations) { window.__noteforgeNativeDeleteAnnotations(r); } else { window.__pendingNativeDeleteAnnotations = r; } })($quotedDel);",
          null,
        )
      }
      // v1.3 Batch 3 学习 Web：StudyWebActivity 的截屏 / 抓取 / 下载结果回传前端；
      // 冷启时页面还没注册处理器则先暂存在 window.__pendingNativeWebCapture。
      val webCaptureRaw = inkPrefs.getString("pending_web_capture_json", null)
      if (!webCaptureRaw.isNullOrBlank()) {
        inkPrefs.edit().remove("pending_web_capture_json").apply()
        val captures = mutableListOf<String>()
        val trimmed = webCaptureRaw.trim()
        try {
          if (trimmed.startsWith("[")) {
            val arr = org.json.JSONArray(trimmed)
            for (i in 0 until arr.length()) {
              arr.opt(i)?.let { captures.add(it.toString()) }
            }
          } else {
            captures.add(trimmed)
          }
        } catch (_: Exception) {
          captures.add(trimmed)
        }
        captures.forEachIndexed { index, item ->
          val quotedWeb = JSONObject.quote(item)
          android.os.Handler(mainLooper).postDelayed({
            bridgeWebView?.evaluateJavascript(
              "(function(r){ if (window.__noteforgeNativeWebCapture) { window.__noteforgeNativeWebCapture(r); } else { window.__pendingNativeWebCapture = r; } })($quotedWeb);",
              null,
            )
          }, 160L * index)
        }
      }
    }, 350)
  }

  /**
   * 旧版原生同步 / 导入把附件与手写放在 files/library、files/noteforge_ink，
   * 而 Rust 数据库里的 file_path 指向应用数据根目录（/data/user/0/<pkg>/library），
   * 导致文件明明在本地却每本书都显示「仅云端」。启动时把旧目录里的文件搬到根目录一次。
   */
  private fun migrateLegacyAssetDirs() {
    val root = filesDir.parentFile ?: return
    for (name in listOf("library", "noteforge_ink")) {
      val legacy = File(filesDir, name)
      val target = File(root, name)
      if (!legacy.isDirectory || legacy.canonicalPath == target.canonicalPath) continue
      if (!target.exists()) target.mkdirs()
      legacy.listFiles()?.forEach { src ->
        try {
          val dest = File(target, src.name)
          if (!dest.exists()) {
            if (!src.renameTo(dest)) {
              src.copyTo(dest, overwrite = false)
              src.delete()
            }
          }
        } catch (_: Exception) {
        }
      }
    }
  }

  private fun applySystemBarTheme(isDark: Boolean) {
    val bgColor = if (isDark) Color.parseColor("#141C2B") else Color.parseColor("#F4F0E8")
    enableEdgeToEdge(
      statusBarStyle = if (isDark) SystemBarStyle.dark(bgColor) else SystemBarStyle.light(bgColor, bgColor),
      navigationBarStyle = if (isDark) SystemBarStyle.dark(bgColor) else SystemBarStyle.light(bgColor, bgColor),
    )
    findViewById<View>(android.R.id.content)?.setBackgroundColor(bgColor)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    migrateLegacyAssetDirs()
    val paperColor = Color.parseColor("#F4F0E8")
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.light(paperColor, paperColor),
      navigationBarStyle = SystemBarStyle.light(paperColor, paperColor),
    )
    super.onCreate(savedInstanceState)
    maybeRunOcrSelfTest()

    val content = findViewById<View>(android.R.id.content)
    content.setBackgroundColor(paperColor)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
      )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }

    val backCallback = object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val webView = bridgeWebView
        if (webView == null) {
          moveTaskToBack(true)
          return
        }
        // Unwind one JS layer per press (modals → reader sub-panels → reader →
        // shelf → home tab). Only background the app when JS reports false.
        webView.evaluateJavascript(
          "(function(){ try { return (window.__noteforgeHandleBack && window.__noteforgeHandleBack()) ? 'true' : 'false'; } catch (e) { return 'false'; } })()",
        ) { result ->
          val handled = result != null && result.trim().trim('"') == "true"
          if (!handled) {
            moveTaskToBack(true)
          }
        }
      }
    }
    backCallback.isEnabled = true
    onBackPressedDispatcher.addCallback(this, backCallback)
  }

  override fun onDestroy() {
    try {
      ttsEngine?.stop()
      ttsEngine?.shutdown()
    } catch (_: Exception) {
    }
    ttsEngine = null
    ttsReady = false
    super.onDestroy()
  }
}

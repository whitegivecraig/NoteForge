package com.noteforge.zhishu

import android.content.Context
import android.graphics.RectF
import android.graphics.pdf.PdfRenderer
import android.os.Build
import android.util.Log
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.text.PDFTextStripper
import com.tom_roush.pdfbox.text.TextPosition
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * 原生划词（PDF 文字层）数据模型与提取器。
 *
 * 坐标一律归一化到 0..1（原点在页面左上角），与桌面/WebView 侧高亮批注的
 * `geometry_json.rects`（x/y/w/h 归一化）保持一致，写入后两端可互相叠加显示。
 *
 * 文字层来源：
 *  - Android 15+（API 35）：`PdfRenderer.Page.getTextContents()`，系统级、零依赖；
 *  - API < 35：PdfBox-Android（纯 Java，Apache-2.0）按字符坐标提取。
 * 结果按「文档 + 页」落盘 JSON 缓存（noteforge_ink/text_cache），二次打开直接命中。
 */

/** 归一化坐标（0..1）下的单个字符格；[line] 为所在行的下标（阅读顺序）。 */
class PdfChar(
  val ch: String,
  val line: Int,
  val left: Float,
  val top: Float,
  val right: Float,
  val bottom: Float,
)

/** 一页的文字层：按阅读顺序展开的字符序列 + 每行矩形（归一化）。 */
class PdfPageText(
  val chars: List<PdfChar>,
  val lineRects: List<RectF>,
) {
  /** 每行在 [chars] 中的下标区间（字符按行连续存放）。 */
  val lineRanges: List<IntRange> = run {
    val out = ArrayList<IntRange>()
    var start = 0
    while (start < chars.size) {
      val line = chars[start].line
      var end = start
      while (end + 1 < chars.size && chars[end + 1].line == line) end++
      out.add(start..end)
      start = end + 1
    }
    out
  }

  val isEmpty: Boolean get() = chars.isEmpty()

  /** 选中闭区间 [start, end] 的文字，跨行处补 '\n'。 */
  fun selectionText(start: Int, end: Int): String {
    if (chars.isEmpty()) return ""
    val s = start.coerceIn(0, chars.size - 1)
    val e = end.coerceIn(0, chars.size - 1)
    val lo = min(s, e)
    val hi = max(s, e)
    val sb = StringBuilder()
    var prevLine = -1
    for (i in lo..hi) {
      val c = chars[i]
      if (prevLine != -1 && c.line != prevLine) sb.append('\n')
      sb.append(c.ch)
      prevLine = c.line
    }
    return sb.toString()
  }

  /**
   * 选中闭区间按视觉行合并后的归一化矩形（写入高亮批注的 rects）。
   * 按「垂直重叠 + 水平相邻」合并，而不是按 [PdfChar.line]：同一视觉行混排不同字号/基线的
   * 文本（如行内代码）可能被拆成多个 line 分组，这里仍合并成一条矩形；两栏文本因水平间隙
   * 过大不会被错误连成一条。
   */
  fun selectionRects(start: Int, end: Int): List<RectF> {
    if (chars.isEmpty()) return emptyList()
    val s = start.coerceIn(0, chars.size - 1)
    val e = end.coerceIn(0, chars.size - 1)
    val lo = min(s, e)
    val hi = max(s, e)
    val out = ArrayList<RectF>()
    var rect: RectF? = null
    for (i in lo..hi) {
      val c = chars[i]
      val cur = rect
      if (cur == null) {
        rect = RectF(c.left, c.top, c.right, c.bottom)
        continue
      }
      val curH = cur.bottom - cur.top
      val chH = c.bottom - c.top
      val overlap = min(cur.bottom, c.bottom) - max(cur.top, c.top)
      val minH = min(curH, chH)
      val sameRow = minH > 0f && overlap > minH * 0.45f
      val lineH = max(curH, chH).coerceAtLeast(1e-4f)
      val gap = c.left - cur.right
      val adjacent = gap <= lineH * 1.8f && c.left >= cur.left - lineH * 0.5f
      if (sameRow && adjacent) {
        cur.left = min(cur.left, c.left)
        cur.top = min(cur.top, c.top)
        cur.right = max(cur.right, c.right)
        cur.bottom = max(cur.bottom, c.bottom)
      } else {
        out.add(cur)
        rect = RectF(c.left, c.top, c.right, c.bottom)
      }
    }
    rect?.let { out.add(it) }
    return out
  }
}

object PdfTextExtractor {
  private const val TAG = "PdfTextExtractor"
  private const val CACHE_VERSION = 1

  /** 未归一化前的原始字符格（PDF 点坐标，原点左上）。 */
  private class RawChar(
    val ch: String,
    val left: Float,
    val top: Float,
    val right: Float,
    val bottom: Float,
  )

  // ---------------------------------------------------------------- cache

  private fun cacheDir(context: Context): File {
    val dir = File(context.filesDir.parentFile ?: context.filesDir, "noteforge_ink/text_cache")
    if (!dir.isDirectory) dir.mkdirs()
    return dir
  }

  private fun cacheFile(context: Context, docKey: String, pageIndex: Int): File =
    File(cacheDir(context), "${docKey}_p${pageIndex + 1}.json")

  fun readCache(context: Context, docKey: String, pageIndex: Int): PdfPageText? {
    val file = cacheFile(context, docKey, pageIndex)
    if (!file.isFile) return null
    return try {
      val parsed = parseJson(file.readText())
      // 空结果不当作有效缓存：扫描件/提取失败可能随时间或系统版本改善，允许重新提取。
      if (parsed == null || parsed.isEmpty) null else parsed
    } catch (_: Exception) {
      null
    }
  }

  /** 空结果不当作有效缓存：扫描件/提取失败可能随时间或系统版本改善，允许重新提取。 */

  fun writeCache(context: Context, docKey: String, pageIndex: Int, page: PdfPageText) {
    try {
      val file = cacheFile(context, docKey, pageIndex)
      val tmp = File(file.parentFile, file.name + ".tmp")
      tmp.writeText(toJson(page))
      if (!tmp.renameTo(file)) {
        file.delete()
        tmp.renameTo(file)
      }
    } catch (_: Exception) {
      // 缓存失败不影响划词本身
    }
  }

  private fun r4(v: Float): Double = Math.round(v * 10000f) / 10000.0

  private fun toJson(page: PdfPageText): String {
    val root = JSONObject()
    root.put("v", CACHE_VERSION)
    val lines = JSONArray()
    for (r in page.lineRects) {
      lines.put(JSONArray().put(r4(r.left)).put(r4(r.top)).put(r4(r.right)).put(r4(r.bottom)))
    }
    root.put("lines", lines)
    val chars = JSONArray()
    for (c in page.chars) {
      chars.put(
        JSONArray()
          .put(c.ch)
          .put(c.line)
          .put(r4(c.left))
          .put(r4(c.top))
          .put(r4(c.right))
          .put(r4(c.bottom)),
      )
    }
    root.put("chars", chars)
    return root.toString()
  }

  private fun parseJson(raw: String): PdfPageText? {
    val root = JSONObject(raw)
    if (root.optInt("v", 0) != CACHE_VERSION) return null
    val linesArr = root.optJSONArray("lines") ?: return null
    val lineRects = ArrayList<RectF>(linesArr.length())
    for (i in 0 until linesArr.length()) {
      val a = linesArr.optJSONArray(i) ?: continue
      if (a.length() < 4) continue
      lineRects.add(
        RectF(
          a.optDouble(0, 0.0).toFloat(),
          a.optDouble(1, 0.0).toFloat(),
          a.optDouble(2, 0.0).toFloat(),
          a.optDouble(3, 0.0).toFloat(),
        ),
      )
    }
    val charsArr = root.optJSONArray("chars") ?: return null
    val chars = ArrayList<PdfChar>(charsArr.length())
    for (i in 0 until charsArr.length()) {
      val a = charsArr.optJSONArray(i) ?: continue
      if (a.length() < 6) continue
      chars.add(
        PdfChar(
          a.optString(0),
          a.optInt(1),
          a.optDouble(2, 0.0).toFloat(),
          a.optDouble(3, 0.0).toFloat(),
          a.optDouble(4, 0.0).toFloat(),
          a.optDouble(5, 0.0).toFloat(),
        ),
      )
    }
    return PdfPageText(chars, lineRects)
  }

  // ------------------------------------------------------- platform (API 35+)

  /**
   * 用 Android 15+ 的 `PdfRenderer.Page.getTextContents()` 提取一页文字层。
   * 必须在持有 PdfRenderer 锁的线程上调用（PdfRenderer 非线程安全）。
   */
  fun extractWithPlatformPage(page: PdfRenderer.Page): PdfPageText? {
    if (Build.VERSION.SDK_INT < 35) return null
    val pw = page.width.toFloat()
    val ph = page.height.toFloat()
    if (pw <= 0f || ph <= 0f) return null
    val contents = try {
      page.textContents
    } catch (t: Throwable) {
      Log.w(TAG, "getTextContents failed: ${t.message}")
      return null
    }
    if (contents.isEmpty()) return PdfPageText(emptyList(), emptyList())
    val raw = ArrayList<RawChar>(512)
    for (item in contents) {
      val text = item.text ?: continue
      if (text.isBlank()) continue
      val bounds = item.bounds ?: continue
      if (bounds.isEmpty()) continue
      // 平台返回的 bounds 与 page.width/height 同为 PDF 点坐标（原点左上）。
      val normalized = bounds.size == 1 || bounds.size == text.length
      val rects = if (normalized) bounds else listOf(unionRect(bounds))
      if (rects.size == 1) {
        appendDistributed(raw, text, rects[0], pw, ph)
      } else {
        // 一行文字被拆成多段矩形：按字符数均分到各段，再段内水平均分。
        val n = rects.size
        var cursor = 0
        for (k in 0 until n) {
          val remaining = text.length - cursor
          val take = if (k == n - 1) remaining else max(1, remaining / (n - k))
          if (take <= 0) break
          appendDistributed(raw, text.substring(cursor, cursor + take), rects[k], pw, ph)
          cursor += take
        }
      }
    }
    return buildPageText(raw)
  }

  private fun unionRect(bounds: List<RectF>): RectF {
    val u = RectF(bounds[0])
    for (i in 1 until bounds.size) u.union(bounds[i])
    return u
  }

  /** 把一段文字按字符数水平均分到 [rect] 上，并归一化到 0..1。 */
  private fun appendDistributed(raw: MutableList<RawChar>, text: String, rect: RectF, pw: Float, ph: Float) {
    val left = rect.left / pw
    val top = rect.top / ph
    val right = rect.right / pw
    val bottom = rect.bottom / ph
    if (right - left <= 1e-5f || bottom - top <= 1e-5f) return
    val n = text.length
    val step = (right - left) / n
    for (i in 0 until n) {
      val ch = text[i].toString()
      if (ch == " " || ch == "\u00a0" || ch == "\n" || ch == "\t") continue
      raw.add(
        RawChar(
          ch,
          (left + step * i).coerceIn(0f, 1f),
          top.coerceIn(0f, 1f),
          (left + step * (i + 1)).coerceIn(0f, 1f),
          bottom.coerceIn(0f, 1f),
        ),
      )
    }
  }

  // ------------------------------------------------------- PdfBox (< API 35)

  /**
   * 用 PdfBox-Android 提取一页文字层（API < 35 的回退路径）。
   * 注意：PdfBox 的坐标是 PDF 点、原点左上（`yDirAdj` 为基线，`top = yDirAdj - heightDir`）。
   */
  fun extractWithPdfBox(context: Context, pdfPath: String, pageIndex: Int): PdfPageText? {
    val file = File(pdfPath)
    if (!file.isFile) return null
    var doc: PDDocument? = null
    try {
      PDFBoxResourceLoader.init(context.applicationContext)
      doc = PDDocument.load(file)
      if (pageIndex < 0 || pageIndex >= doc.numberOfPages) return null
      val page = doc.getPage(pageIndex)
      val box = try {
        page.cropBox
      } catch (_: Exception) {
        null
      } ?: page.mediaBox
      val rotation = ((page.rotation % 360) + 360) % 360
      val pw: Float
      val ph: Float
      if (rotation == 90 || rotation == 270) {
        pw = box.height
        ph = box.width
      } else {
        pw = box.width
        ph = box.height
      }
      if (pw <= 0f || ph <= 0f) return null
      val raw = ArrayList<RawChar>(512)
      val stripper = object : PDFTextStripper() {
        override fun writeString(text: String?, textPositions: MutableList<TextPosition>?) {
          val list = textPositions ?: return
          for (tp in list) {
            val uni = tp.unicode ?: continue
            if (uni.isBlank()) continue
            val w = tp.widthDirAdj
            val h = tp.heightDir
            if (w <= 0f || h <= 0f) continue
            val left = tp.xDirAdj
            val top = tp.yDirAdj - h
            val nx0 = (left / pw).coerceIn(0f, 1f)
            val ny0 = (top / ph).coerceIn(0f, 1f)
            val nx1 = ((left + w) / pw).coerceIn(0f, 1f)
            val ny1 = ((top + h) / ph).coerceIn(0f, 1f)
            if (nx1 - nx0 <= 1e-5f || ny1 - ny0 <= 1e-5f) continue
            raw.add(RawChar(uni, nx0, ny0, nx1, ny1))
          }
        }
      }
      stripper.startPage = pageIndex + 1
      stripper.endPage = pageIndex + 1
      stripper.sortByPosition = true
      stripper.getText(doc)
      return buildPageText(raw)
    } catch (t: Throwable) {
      Log.w(TAG, "pdfbox extract failed: ${t.message}")
      return null
    } finally {
      try {
        doc?.close()
      } catch (_: Exception) {
      }
    }
  }

  // ------------------------------------------------------- layout

  /**
   * 把原始字符格聚成行（按垂直重叠聚类，行内按 x 排序），并按阅读顺序展开。
   * 对双栏/竖排不做严格重排（v1），但同页多栏的每一行都会各自成行。
   */
  private fun buildPageText(raw: List<RawChar>): PdfPageText {
    if (raw.isEmpty()) return PdfPageText(emptyList(), emptyList())
    val items = raw.filter { it.right > it.left + 1e-5f && it.bottom > it.top + 1e-5f }
    if (items.isEmpty()) return PdfPageText(emptyList(), emptyList())
    val sorted = items.sortedWith(compareBy({ (it.top + it.bottom) / 2f }, { it.left }))

    val buckets = ArrayList<MutableList<RawChar>>()
    // 每个桶的 [top, bottom, centerY]
    val bands = ArrayList<FloatArray>()
    for (c in sorted) {
      val h = c.bottom - c.top
      val cy = (c.top + c.bottom) / 2f
      var best = -1
      var bestDist = Float.MAX_VALUE
      for (i in buckets.indices) {
        val band = bands[i]
        val bh = band[1] - band[0]
        val overlap = min(c.bottom, band[1]) - max(c.top, band[0])
        val minH = min(h, bh)
        if (minH > 0f && overlap > minH * 0.45f) {
          val dist = abs(cy - band[2])
          if (dist < bestDist) {
            bestDist = dist
            best = i
          }
        }
      }
      if (best >= 0) {
        buckets[best].add(c)
        val band = bands[best]
        band[0] = min(band[0], c.top)
        band[1] = max(band[1], c.bottom)
        band[2] = (band[0] + band[1]) / 2f
      } else {
        buckets.add(mutableListOf(c))
        bands.add(floatArrayOf(c.top, c.bottom, cy))
      }
    }

    val order = buckets.indices.sortedWith(
      compareBy({ bands[it][0] }, { buckets[it].minOf { c -> c.left } }),
    )

    val chars = ArrayList<PdfChar>(items.size)
    val lineRects = ArrayList<RectF>(order.size)
    var lineIdx = 0
    for (bi in order) {
      val bucket = buckets[bi].sortedBy { it.left }
      // 同一行内被大间距切开的列段：单独成行（避免把左右两栏拼成一行）。
      val lineH = (bands[bi][1] - bands[bi][0]).coerceAtLeast(1e-4f)
      val segments = ArrayList<MutableList<RawChar>>()
      var current = mutableListOf<RawChar>()
      for (c in bucket) {
        val prev = current.lastOrNull()
        if (prev != null && c.left - prev.right > lineH * 2.2f) {
          segments.add(current)
          current = mutableListOf()
        }
        current.add(c)
      }
      if (current.isNotEmpty()) segments.add(current)
      for (seg in segments) {
        if (seg.isEmpty()) continue
        var l = 1f
        var t = 1f
        var r = 0f
        var b = 0f
        for (c in seg) {
          chars.add(PdfChar(c.ch, lineIdx, c.left, c.top, c.right, c.bottom))
          l = min(l, c.left)
          t = min(t, c.top)
          r = max(r, c.right)
          b = max(b, c.bottom)
        }
        lineRects.add(RectF(l, t, r, b))
        lineIdx++
      }
    }
    return PdfPageText(chars, lineRects)
  }
}

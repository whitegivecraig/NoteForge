package com.noteforge.zhishu

import android.content.SharedPreferences
import android.graphics.Color
import org.json.JSONArray
import org.json.JSONObject

/**
 * v2.4.x 笔盒数据：每支笔 = 工具 + 颜色 + 线宽 + 名称。
 * 与 WebView 划词页（src/lib/penBox.ts）共用同一份 JSON 结构，统一存在
 * SharedPreferences noteforge_ink_prefs / pen_box_v1；上限 12 支。
 */
data class InkPen(
  val id: String,
  val name: String,
  val tool: InkCanvasView.Tool,
  /** 小写 #rrggbb */
  val color: String,
  val width: Float,
) {
  val toolKey: String
    get() = InkPenBox.toolKey(tool)

  val toolLabel: String
    get() = InkPenBox.toolLabel(tool)
}

object InkPenBox {
  const val PREFS = NativeInkActivity.PREFS_INK
  const val KEY_LIST = "pen_box_v1"
  const val KEY_UPDATED_AT = "pen_box_v1_updated_at"
  const val KEY_LAST = "pen_box_last_v1"
  const val MAX_PENS = 12

  val COLORS = listOf(
    "#142238", "#a8422d", "#3d5d82", "#f59e0b",
    "#16a34a", "#7c3aed", "#db2777", "#0f766e",
  )
  val WIDTHS = listOf(1f, 2f, 3f, 4f, 5f, 6f, 8f, 10f, 12f, 16f)

  fun toolKey(tool: InkCanvasView.Tool): String = when (tool) {
    InkCanvasView.Tool.PEN -> "pen"
    InkCanvasView.Tool.HIGHLIGHTER -> "highlighter"
    InkCanvasView.Tool.ERASER -> "eraser"
  }

  fun toolLabel(tool: InkCanvasView.Tool): String = when (tool) {
    InkCanvasView.Tool.PEN -> "钢笔"
    InkCanvasView.Tool.HIGHLIGHTER -> "荧光笔"
    InkCanvasView.Tool.ERASER -> "橡皮擦"
  }

  fun parseTool(raw: String?): InkCanvasView.Tool? = when (raw?.trim()?.lowercase()) {
    "pen" -> InkCanvasView.Tool.PEN
    "highlighter" -> InkCanvasView.Tool.HIGHLIGHTER
    "eraser" -> InkCanvasView.Tool.ERASER
    else -> null
  }

  fun normalizeHex(raw: String?): String? {
    val m = Regex("^#?([0-9a-fA-F]{6})$").find(raw?.trim() ?: return null) ?: return null
    return "#" + m.groupValues[1].lowercase()
  }

  fun hexToColor(hex: String?): Int? {
    val normalized = normalizeHex(hex) ?: return null
    return try {
      Color.parseColor(normalized)
    } catch (_: Exception) {
      null
    }
  }

  fun intToHex(color: Int): String = String.format("#%06x", color and 0xFFFFFF)

  fun normalizeWidth(raw: Float): Float? {
    if (!(raw > 0f) || raw.isNaN() || raw.isInfinite()) return null
    val clamped = raw.coerceIn(1f, 16f)
    return Math.round(clamped * 10f) / 10f
  }

  fun defaultPens(): MutableList<InkPen> = mutableListOf(
    InkPen("preset-black-2", "黑笔 · 细", InkCanvasView.Tool.PEN, "#142238", 2f),
    InkPen("preset-black-4", "黑笔 · 中", InkCanvasView.Tool.PEN, "#142238", 4f),
    InkPen("preset-red-4", "红笔批改", InkCanvasView.Tool.PEN, "#a8422d", 4f),
    InkPen("preset-blue-4", "蓝笔标注", InkCanvasView.Tool.PEN, "#3d5d82", 4f),
    InkPen("preset-yellow-8", "黄荧光", InkCanvasView.Tool.HIGHLIGHTER, "#f59e0b", 8f),
    InkPen("preset-green-8", "绿荧光", InkCanvasView.Tool.HIGHLIGHTER, "#16a34a", 8f),
  )

  /** 解析笔盒 JSON；不合法返回 null（空数组合法，由调用方决定是否回退默认）。 */
  fun parse(json: String?): MutableList<InkPen>? {
    if (json.isNullOrBlank()) return null
    return try {
      val arr = JSONArray(json)
      val out = mutableListOf<InkPen>()
      val seen = mutableSetOf<String>()
      for (i in 0 until arr.length()) {
        if (out.size >= MAX_PENS) break
        val obj = arr.optJSONObject(i) ?: continue
        val tool = parseTool(obj.optString("tool", "")) ?: continue
        val color = normalizeHex(obj.optString("color", "")) ?: continue
        val width = normalizeWidth(obj.optDouble("width", Double.NaN).toFloat()) ?: continue
        var id = obj.optString("id", "").trim().ifBlank { "pen-${out.size + 1}" }
        while (seen.contains(id)) id = "$id-${out.size + 1}"
        seen.add(id)
        val rawName = obj.optString("name", "").trim()
        val name = (if (rawName.isBlank()) "${toolLabel(tool)} $width" else rawName).take(16)
        out.add(InkPen(id, name, tool, color, width))
      }
      out
    } catch (_: Exception) {
      null
    }
  }

  fun toJson(pens: List<InkPen>): String {
    val arr = JSONArray()
    for (pen in pens.take(MAX_PENS)) {
      arr.put(
        JSONObject().apply {
          put("id", pen.id)
          put("name", pen.name)
          put("tool", toolKey(pen.tool))
          put("color", pen.color)
          put("width", pen.width.toDouble())
        },
      )
    }
    return arr.toString()
  }

  fun load(prefs: SharedPreferences): MutableList<InkPen> {
    val parsed = parse(prefs.getString(KEY_LIST, null))
    return if (parsed != null && parsed.isNotEmpty()) parsed else defaultPens()
  }

  fun updatedAt(prefs: SharedPreferences): Long = prefs.getLong(KEY_UPDATED_AT, 0L)

  fun save(prefs: SharedPreferences, pens: List<InkPen>) {
    saveAt(prefs, pens, System.currentTimeMillis())
  }

  fun saveAt(prefs: SharedPreferences, pens: List<InkPen>, updatedAt: Long) {
    prefs.edit()
      .putString(KEY_LIST, toJson(pens.take(MAX_PENS)))
      .putLong(KEY_UPDATED_AT, if (updatedAt > 0L) updatedAt else System.currentTimeMillis())
      .apply()
  }

  fun findMatching(pens: List<InkPen>, tool: InkCanvasView.Tool, color: Int, width: Float): InkPen? {
    val hex = intToHex(color)
    return pens.firstOrNull { it.tool == tool && it.color == hex && kotlin.math.abs(it.width - width) < 0.01f }
  }

  /** 记住上次用笔（跨文档共享），下次进入原生手写页自动恢复。 */
  fun loadLast(prefs: SharedPreferences): InkPen? {
    val raw = prefs.getString(KEY_LAST, null) ?: return null
    return parse("[$raw]")?.firstOrNull()
  }

  fun saveLast(prefs: SharedPreferences, tool: InkCanvasView.Tool, color: Int, width: Float) {
    val obj = JSONObject().apply {
      put("tool", toolKey(tool))
      put("color", intToHex(color))
      put("width", width.toDouble())
    }
    prefs.edit().putString(KEY_LAST, obj.toString()).apply()
  }
}

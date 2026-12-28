package app.okzar.wear

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.view.MotionEvent
import android.view.View
import java.util.Locale
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

private val NAVY = Color.parseColor("#070D1C")
private val CRIMSON = Color.parseColor("#3A0A18") // düello ve eleme antrenmandan ilk bakışta ayrılsın
private val PANEL = Color.parseColor("#1B2744")
private val GOLD = Color.parseColor("#FFC928")
private val RED = Color.parseColor("#E01B36")
private val BLUE = Color.parseColor("#1B63D6")
private val GREEN = Color.parseColor("#22C55E")
private val MUTED = Color.parseColor("#A9B4CC")
private val TURKISH = Locale.forLanguageTag("tr")

/** Yuvarlak ekrana çizen ekranların ortak temeli. Ölçüler ekran yarıçapına göredir. */
abstract class RoundScreen(context: Context) : View(context) {
    protected val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val textPaint = TextPaint(Paint.ANTI_ALIAS_FLAG)
    private val headline = Typeface.create("sans-serif-condensed", Typeface.BOLD_ITALIC)
    private val body = Typeface.create("sans-serif", Typeface.NORMAL)

    protected val r get() = min(width, height) / 2f
    protected val cx get() = width / 2f
    protected val cy get() = height / 2f

    /** Ekranın üst kenarından yarıçap cinsinden uzaklık (0 üst, 1 orta, 2 alt). */
    protected fun y(fraction: Float) = cy - r + fraction * r

    init {
        setBackgroundColor(NAVY)
    }

    /** Tek satır metin. Saatin yazı tipi geniş çıkarsa [maxWidth] içine sığacak kadar küçültülür. */
    protected fun text(
        canvas: Canvas, text: String, x: Float, middleY: Float, size: Float, color: Int,
        bold: Boolean = true, maxWidth: Float = chord(middleY, size * r / 2),
    ) {
        textPaint.typeface = if (bold) headline else body
        textPaint.textSize = size * r
        textPaint.color = color
        textPaint.textAlign = Paint.Align.CENTER
        val measured = textPaint.measureText(text)
        if (measured > maxWidth) textPaint.textSize *= maxWidth / measured
        canvas.drawText(text, x, middleY - (textPaint.ascent() + textPaint.descent()) / 2, textPaint)
    }

    /** Yuvarlak ekranın o yükseklikteki kullanılabilir genişliği. */
    private fun chord(middleY: Float, halfHeight: Float): Float {
        val distance = abs(middleY - cy) + halfHeight
        return 2 * 0.9f * sqrt(max(0f, r * r - distance * distance))
    }

    /** Satırlara bölünen, dikeyde [middleY] çevresine ortalanan metin. */
    protected fun paragraph(canvas: Canvas, text: String, middleY: Float, size: Float, color: Int, widthFraction: Float) {
        textPaint.typeface = body
        textPaint.textSize = size * r
        textPaint.color = color
        textPaint.textAlign = Paint.Align.LEFT
        val width = (widthFraction * r).toInt()
        val layout = StaticLayout.Builder.obtain(text, 0, text.length, textPaint, width)
            .setAlignment(Layout.Alignment.ALIGN_CENTER)
            .build()
        canvas.save()
        canvas.translate(cx - width / 2f, middleY - layout.height / 2f)
        layout.draw(canvas)
        canvas.restore()
    }

    /** OKZAR'ın sağa eğik düğmesi. */
    protected fun button(canvas: Canvas, label: String, middleY: Float, halfWidth: Float, halfHeight: Float) {
        val slant = halfHeight * 0.5f
        val shape = Path().apply {
            moveTo(cx - halfWidth + slant, middleY - halfHeight)
            lineTo(cx + halfWidth + slant, middleY - halfHeight)
            lineTo(cx + halfWidth - slant, middleY + halfHeight)
            lineTo(cx - halfWidth - slant, middleY + halfHeight)
            close()
        }
        paint.style = Paint.Style.FILL
        paint.color = GOLD
        canvas.drawPath(shape, paint)
        text(canvas, label, cx, middleY, 0.24f, NAVY, maxWidth = 2 * halfWidth - 2.5f * slant)
    }

    abstract fun onTap(x: Float, y: Float)

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_UP) onTap(event.x, event.y)
        return true
    }
}

/** Başlık, büyük değer ve açıklama: eşleştirme kodu, bekleme, sonuç ve hata ekranları. */
@SuppressLint("ViewConstructor")
class MessageScreen(
    context: Context,
    private val title: String,
    private val value: String?,
    private val message: String,
    private val footer: String? = null,
    private val button: String? = null,
    isMatch: Boolean = false,
    private val secondary: Pair<String, () -> Unit>? = null,
    private val onAction: () -> Unit = {},
) : RoundScreen(context) {

    init {
        if (isMatch) setBackgroundColor(CRIMSON)
        contentDescription = listOfNotNull(title, value, message, button, secondary?.first, footer).joinToString(". ")
    }

    override fun onDraw(canvas: Canvas) {
        text(canvas, title, cx, y(0.36f), 0.2f, GOLD)
        if (value != null) {
            text(canvas, value, cx, y(0.78f), 0.5f, Color.WHITE)
            paragraph(canvas, message, y(if (secondary == null) 1.25f else 1.12f), 0.145f, MUTED, 1.5f)
        } else {
            paragraph(canvas, message, y(0.95f), 0.165f, Color.WHITE, 1.6f)
        }
        if (secondary != null) text(canvas, secondary.first, cx, y(1.76f), 0.14f, Color.WHITE, bold = false)
        if (button != null) button(canvas, button, y(if (secondary == null) 1.6f else 1.45f), 0.5f * r, 0.17f * r)
        else if (footer != null) paragraph(canvas, footer, y(1.64f), 0.115f, MUTED, 1.3f)
    }

    override fun onTap(x: Float, y: Float) {
        if (secondary != null && y > y(1.65f)) secondary.second()
        else if (y > y(if (secondary == null) 1.4f else 1.25f)) onAction()
    }
}

/** Düello için rakip listesi. Sığmayanlar sonraki sayfadadır. */
@SuppressLint("ViewConstructor")
class RivalScreen(
    context: Context,
    private val names: List<String>,
    private val onPick: (Int) -> Unit,
    private val onBack: () -> Unit,
) : RoundScreen(context) {
    private var page = 0
    private val hasPages get() = names.size > ROWS

    init {
        setBackgroundColor(CRIMSON)
        update()
    }

    private fun shown() = names.drop(page * ROWS).take(ROWS)

    private fun update() {
        contentDescription = "RAKİP SEÇ. ${shown().joinToString(". ")}"
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        text(canvas, "RAKİP SEÇ", cx, y(0.3f), 0.18f, GOLD)
        shown().forEachIndexed { i, name ->
            val middle = y(FIRST + i * GAP)
            paint.style = Paint.Style.FILL
            paint.color = PANEL
            val half = 0.72f * r
            canvas.drawRoundRect(RectF(cx - half, middle - 0.16f * r, cx + half, middle + 0.16f * r), 0.1f * r, 0.1f * r, paint)
            text(canvas, name, cx, middle, 0.17f, Color.WHITE, maxWidth = 1.3f * r)
        }
        if (hasPages) {
            text(canvas, "Geri", cx - 0.28f * r, y(1.72f), 0.14f, MUTED, bold = false, maxWidth = 0.4f * r)
            text(canvas, "Diğerleri", cx + 0.24f * r, y(1.72f), 0.14f, GOLD, bold = false, maxWidth = 0.5f * r)
        } else {
            text(canvas, "Geri", cx, y(1.72f), 0.14f, MUTED, bold = false)
        }
    }

    override fun onTap(x: Float, y: Float) {
        if (y > y(1.56f)) {
            if (!hasPages || x < cx) return onBack()
            page = if ((page + 1) * ROWS < names.size) page + 1 else 0
            return update()
        }
        val row = shown().indices.firstOrNull { abs(y - y(FIRST + it * GAP)) < GAP / 2 * r } ?: return
        onPick(page * ROWS + row)
    }

    private companion object {
        const val ROWS = 3
        const val FIRST = 0.62f
        const val GAP = 0.38f
    }
}

/** Atış ekranı: canlı nabız, varsa resmî süre ve her oktan sonra basılan ATTIM düğmesi. */
@SuppressLint("ViewConstructor")
class ShootScreen(
    context: Context,
    private val label: String,
    private val arrowsPerEnd: Int,
    isMatch: Boolean,
    private val onShot: () -> Unit,
    private val onSkip: () -> Unit,
    private val onDuel: (() -> Unit)?,
) : RoundScreen(context) {
    private val heart = Path()
    private val canDuel get() = onDuel != null && clock == null && shotCount == 0

    var shotCount = 0
        set(value) {
            field = value
            update()
        }
    var bpm: Int? = null
        set(value) {
            field = value
            update()
        }
    var clock: Clock? = null
        set(value) {
            field = value
            update()
        }
    /** Antrenman dışında modun adı ve skoru, örneğin "Düello · 4 - 2". */
    var mode = ""
        set(value) {
            field = value
            update()
        }
    var note = ""
        set(value) {
            field = value
            update()
        }

    init {
        if (isMatch) setBackgroundColor(CRIMSON)
        update()
    }

    private fun update() {
        contentDescription = "$label atış ekranı. $shotCount/$arrowsPerEnd ok. $mode. $note. Nabız ${bpm ?: "aranıyor"}" +
            clock?.let { ". Süre ${it.label}" }.orEmpty()
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        val current = clock
        if (current == null) drawPulse(canvas) else drawClock(canvas, current)
    }

    /** Resmî süre: kenardaki halka boşalır, rengi aşamayı gösterir. */
    private fun drawClock(canvas: Canvas, clock: Clock) {
        val color = when (clock.phase) {
            "shoot" -> GREEN
            "warning" -> GOLD
            "wait" -> MUTED
            else -> RED
        }
        val remaining = clock.remainingMs
        val ring = RectF(cx - 0.94f * r, cy - 0.94f * r, cx + 0.94f * r, cy + 0.94f * r)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 0.09f * r
        paint.color = PANEL
        canvas.drawArc(ring, 0f, 360f, false, paint)
        paint.color = color
        val share = if (clock.phase == "stop") 1f else remaining.toFloat() / clock.totalMs.coerceAtLeast(1)
        canvas.drawArc(ring, -90f, -360f * share.coerceIn(0f, 1f), false, paint)

        drawMode(canvas)
        text(canvas, clock.label.uppercase(TURKISH), cx, y(0.31f), 0.16f, if (color == RED) Color.WHITE else color, maxWidth = r)
        val value = if (clock.phase == "stop") "DUR" else "${(remaining + 999) / 1000}"
        text(canvas, value, cx, y(if (mode.isEmpty()) 0.73f else 0.81f), if (mode.isEmpty()) 0.62f else 0.5f, if (clock.phase == "stop") RED else Color.WHITE, maxWidth = 1.4f * r)

        val arrow = if (arrowsPerEnd > 1) "OK ${shotCount + 1}/$arrowsPerEnd" else label.uppercase(TURKISH)
        val pulse = bpm
        text(canvas, if (pulse == null) arrow else "$arrow · $pulse", cx + if (pulse == null) 0f else 0.1f * r, y(1.1f), 0.18f, Color.WHITE)
        if (pulse != null) drawHeart(canvas, cx - 0.54f * r, y(1.11f), 0.07f * r)

        when {
            clock.canShoot -> button(canvas, "ATTIM", y(1.43f), 0.56f * r, 0.19f * r)
            clock.phase == "stop" && !clock.halted -> button(canvas, "PUAN GİR", y(1.43f), 0.56f * r, 0.19f * r)
            else -> text(canvas, note.ifEmpty { label }, cx, y(1.4f), 0.14f, MUTED, bold = false)
        }
        if (clock.canShoot) text(canvas, "Puan gir", cx, y(1.74f), 0.13f, Color.WHITE, bold = false)
        if (clock.running) postInvalidateDelayed(FRAME_MS)
    }

    private fun drawMode(canvas: Canvas) {
        if (mode.isNotEmpty()) text(canvas, mode.uppercase(TURKISH), cx, y(0.49f), 0.15f, GOLD, maxWidth = 1.3f * r)
    }

    private fun drawPulse(canvas: Canvas) {
        // Kenardaki halka: atılan ok başına bir dilim
        val ring = RectF(cx - 0.95f * r, cy - 0.95f * r, cx + 0.95f * r, cy + 0.95f * r)
        val sweep = 360f / arrowsPerEnd
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 0.06f * r
        repeat(arrowsPerEnd) { i ->
            paint.color = if (i < shotCount) GOLD else PANEL
            canvas.drawArc(ring, -90f + i * sweep + 3f, sweep - 6f, false, paint)
        }
        val arrow = if (arrowsPerEnd > 1) " · OK ${shotCount + 1}/$arrowsPerEnd" else ""
        text(canvas, label.uppercase(TURKISH) + arrow, cx, y(if (mode.isEmpty()) 0.36f else 0.3f), 0.16f, MUTED, maxWidth = r)
        drawMode(canvas)

        drawHeart(canvas, cx - 0.52f * r, y(0.84f), 0.14f * r)
        text(canvas, bpm?.toString() ?: "--", cx + 0.12f * r, y(0.83f), 0.5f, Color.WHITE)
        text(canvas, note.ifEmpty { if (bpm == null) "Nabız aranıyor" else "nabız" }, cx, y(1.14f), 0.13f, MUTED, bold = false)

        button(canvas, "ATTIM", y(1.43f), 0.56f * r, 0.19f * r)
        if (canDuel) {
            text(canvas, "Düello", cx - 0.3f * r, y(1.74f), 0.135f, GOLD, bold = false, maxWidth = 0.45f * r)
            text(canvas, "Puan gir", cx + 0.27f * r, y(1.74f), 0.135f, Color.WHITE, bold = false, maxWidth = 0.5f * r)
        } else {
            text(canvas, "Puan gir", cx, y(1.76f), 0.135f, Color.WHITE, bold = false)
        }
    }

    private fun drawHeart(canvas: Canvas, x: Float, y: Float, s: Float) {
        heart.rewind()
        heart.moveTo(x, y + s)
        heart.cubicTo(x - 1.9f * s, y - 0.3f * s, x - 0.8f * s, y - 1.5f * s, x, y - 0.5f * s)
        heart.cubicTo(x + 0.8f * s, y - 1.5f * s, x + 1.9f * s, y - 0.3f * s, x, y + s)
        paint.style = Paint.Style.FILL
        paint.color = if (bpm == null) PANEL else RED
        canvas.drawPath(heart, paint)
    }

    override fun onTap(x: Float, y: Float) {
        val current = clock
        when {
            y <= y(1.2f) || current?.halted == true -> return
            current != null && !current.canShoot -> if (current.phase == "stop") onSkip()
            y > y(1.63f) -> if (canDuel && x < cx) onDuel?.invoke() else onSkip()
            else -> onShot()
        }
    }

    private companion object {
        const val FRAME_MS = 100L
    }
}

/** Puan kadranı: X tepede, saat yönünde 10'dan 1'e, sonda ıska. Ortası girilen oklar. */
@SuppressLint("ViewConstructor")
class ScoreScreen(
    context: Context,
    private val label: String,
    private val arrowsPerEnd: Int,
    private val isMatch: Boolean,
    private val onArrow: (String) -> Unit,
    private val onUndo: () -> Unit,
    private val onSave: () -> Unit,
    private val onDuel: (() -> Unit)?,
) : RoundScreen(context) {

    var arrows: List<String> = emptyList()
        set(value) {
            field = value
            contentDescription = "$label puan girişi. ${value.joinToString(" ")}"
            invalidate()
        }
    private val isFull get() = arrows.size == arrowsPerEnd

    override fun onDraw(canvas: Canvas) {
        val outer = RectF(cx - 0.98f * r, cy - 0.98f * r, cx + 0.98f * r, cy + 0.98f * r)
        VALUES.forEachIndexed { i, value ->
            val (fill, ink) = colorsOf(value)
            paint.style = Paint.Style.FILL
            paint.color = fill
            paint.alpha = if (isFull) 70 else 255
            canvas.drawArc(outer, -90f + i * STEP - STEP / 2 + 0.8f, STEP - 1.6f, true, paint)
            val angle = (-90.0 + i * STEP) * PI / 180
            val x = cx + 0.78f * r * cos(angle).toFloat()
            val y = cy + 0.78f * r * sin(angle).toFloat()
            text(canvas, value, x, y, 0.25f, if (isFull) MUTED else ink)
        }
        paint.color = if (isMatch) CRIMSON else NAVY
        canvas.drawCircle(cx, cy, INNER * r, paint)

        // Altı oklu seriler iki sıraya bölünür
        val rows = List(arrowsPerEnd) { arrows.getOrNull(it) ?: "·" }.chunked(3)
        rows.forEachIndexed { row, values ->
            values.forEachIndexed { col, value ->
                val y = y(if (rows.size == 1) 0.82f else 0.67f + row * 0.2f)
                text(canvas, value, cx + (col - (values.size - 1) / 2f) * 0.28f * r, y, if (rows.size == 1) 0.24f else 0.19f, Color.WHITE)
            }
        }
        if (isFull) {
            button(canvas, "KAYDET", y(1.14f), 0.45f * r, 0.14f * r)
        } else {
            text(canvas, label.uppercase(TURKISH), cx, y(0.53f), 0.11f, if (isMatch) GOLD else MUTED, maxWidth = 0.5f * r)
            text(canvas, "${total(arrows)}", cx, y(1.14f), 0.25f, GOLD)
        }
        if (arrows.isNotEmpty()) text(canvas, "Geri al", cx, y(1.42f), 0.14f, MUTED, bold = false)
        else if (onDuel != null) text(canvas, "Düello", cx, y(1.42f), 0.14f, GOLD, bold = false)
    }

    override fun onTap(x: Float, y: Float) {
        val dx = x - cx
        val dy = y - cy
        if (hypot(dx, dy) > INNER * r) {
            if (isFull) return
            val degrees = atan2(dy, dx) * 180 / PI + 90 + STEP / 2
            onArrow(VALUES[(((degrees + 360) % 360) / STEP).toInt()])
        } else if (y > y(1.31f)) {
            if (arrows.isNotEmpty()) onUndo() else onDuel?.invoke()
        } else if (isFull && y > y(0.98f)) {
            onSave()
        }
    }

    private fun colorsOf(value: String): Pair<Int, Int> = when (value) {
        "X", "10", "9" -> GOLD to NAVY
        "8", "7" -> RED to Color.WHITE
        "6", "5" -> BLUE to Color.WHITE
        "4", "3" -> Color.BLACK to Color.WHITE
        "2", "1" -> Color.WHITE to NAVY
        else -> PANEL to Color.WHITE
    }

    companion object {
        private val VALUES = listOf("X", "10", "9", "8", "7", "6", "5", "4", "3", "2", "1", "M")
        private const val STEP = 30f
        private const val INNER = 0.57f

        fun total(arrows: List<String>) = arrows.sumOf { if (it == "X") 10 else it.toIntOrNull() ?: 0 }
    }
}

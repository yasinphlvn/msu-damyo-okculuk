package app.okzar.wear

import android.os.SystemClock
import org.json.JSONObject

/** Sunucudaki resmî süre sayacı. Bitiş, saatin yanlış olabilen takvimine değil açık kaldığı süreye göre tutulur. */
class Clock(json: JSONObject) {
    val id: String = json.getString("id")
    val phase: String = json.getString("phase") // prepare, shoot, warning, wait, stop
    val label: String = json.getString("label")
    val totalMs: Long = json.getLong("totalMs")
    val running: Boolean = json.getBoolean("running")
    val halted: Boolean = json.optBoolean("halted")
    private val receivedMs = json.getLong("remainingMs")
    private val receivedAt = SystemClock.elapsedRealtime()

    val remainingMs: Long
        get() = if (running) (receivedMs - (SystemClock.elapsedRealtime() - receivedAt)).coerceAtLeast(0) else receivedMs

    /** Ok yalnızca atış süresinde atılır. */
    val canShoot get() = phase == "shoot" || phase == "warning"

    /** Titreşim ve yeni ekran gerektiren değişiklikleri ayırır. */
    val step get() = "$id/$phase/$halted"
}

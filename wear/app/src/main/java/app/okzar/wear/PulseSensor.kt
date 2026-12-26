package app.okzar.wear

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.SystemClock
import android.util.Log

/**
 * Nabız algılayıcısı. Yalnızca atış ekranı açıkken çalışır. Android bu algılayıcıda
 * yalnızca değişen değeri bildirebilir; nabız sabitken yeni ölçüm gelmemesi normaldir.
 */
class PulseSensor(context: Context, private val onChange: () -> Unit) : SensorEventListener {
    private val manager = context.getSystemService(SensorManager::class.java)!!
    private val sensor: Sensor? = manager.getDefaultSensor(Sensor.TYPE_HEART_RATE)
    private val samples = ArrayDeque<Pair<Long, Int>>()
    private var running = false

    val isAvailable get() = sensor != null

    /** Şu anki nabız; bilekte değilse veya henüz ölçülmediyse null. */
    val current: Int?
        get() = samples.lastOrNull()?.takeIf { it.first > SystemClock.elapsedRealtime() - STALE_MS }?.second

    fun start() {
        if (running || sensor == null) return
        running = manager.registerListener(this, sensor, SensorManager.SENSOR_DELAY_NORMAL)
    }

    fun stop() {
        if (!running) return
        manager.unregisterListener(this)
        samples.clear()
        running = false
    }

    /**
     * Atıştan hemen önceki saniyelerin ortancası. Kol hareketi tek tek ölçümleri
     * saptırabildiği için son değer yerine bu kullanılır.
     */
    fun atShot(): Int? {
        val since = SystemClock.elapsedRealtime() - WINDOW_MS
        val recent = samples.filter { it.first > since }.map { it.second }.sorted()
        return recent.getOrNull(recent.size / 2) ?: current
    }

    override fun onSensorChanged(event: SensorEvent) {
        val bpm = event.values[0].toInt()
        if (BuildConfig.DEBUG) Log.w("OKZAR", "Nabız $bpm, doğruluk ${event.accuracy}")
        val now = SystemClock.elapsedRealtime()
        // Emülatör her ölçümü "güvenilmez" işaretler; deneme derlemesi bu yüzden onları da alır
        if (bpm <= 0 || event.accuracy == SensorManager.SENSOR_STATUS_NO_CONTACT) {
            samples.clear() // saat bilekten çıktı
        } else if (event.accuracy > SensorManager.SENSOR_STATUS_UNRELIABLE || BuildConfig.DEBUG) {
            samples.addLast(now to bpm)
            while (samples.first().first < now - STALE_MS) samples.removeFirst()
        }
        onChange()
    }

    override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) = Unit

    private companion object {
        const val WINDOW_MS = 10_000L
        const val STALE_MS = 60_000L
    }
}

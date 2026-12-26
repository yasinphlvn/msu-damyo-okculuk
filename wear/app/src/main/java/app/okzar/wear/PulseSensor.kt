package app.okzar.wear

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.SystemClock

/** Nabız algılayıcısı. Yalnızca atış ekranı açıkken çalışır. */
class PulseSensor(context: Context, private val onChange: () -> Unit) : SensorEventListener {
    private val manager = context.getSystemService(SensorManager::class.java)!!
    private val sensor: Sensor? = manager.getDefaultSensor(Sensor.TYPE_HEART_RATE)
    private val samples = ArrayDeque<Pair<Long, Int>>()
    private var running = false

    val isAvailable get() = sensor != null

    /** Şu anki nabız; bilekte değilse veya henüz ölçülmediyse null. */
    val current: Int?
        get() = samples.lastOrNull()?.takeIf { it.first > SystemClock.elapsedRealtime() - WINDOW_MS }?.second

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
        return recent.getOrNull(recent.size / 2)
    }

    override fun onSensorChanged(event: SensorEvent) {
        val bpm = event.values[0].toInt()
        if (bpm <= 0 || event.accuracy <= SensorManager.SENSOR_STATUS_UNRELIABLE) return
        val now = SystemClock.elapsedRealtime()
        samples.addLast(now to bpm)
        while (samples.first().first < now - WINDOW_MS) samples.removeFirst()
        onChange()
    }

    override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) = Unit

    private companion object {
        const val WINDOW_MS = 10_000L
    }
}

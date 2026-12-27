package app.okzar.wear

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.util.Log
import android.view.View
import android.view.WindowManager
import java.io.IOException
import java.net.URI
import java.security.SecureRandom
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

/**
 * Tek ekranlı uygulama: eşleştir, telefonda antrenman açılmasını bekle, sonra her
 * seri için atış ve puan ekranları. Hangi ekranın görüneceğini [render] seçer.
 */
class MainActivity : Activity() {
    private lateinit var store: Store
    private lateinit var pulse: PulseSensor
    private val main = Handler(Looper.getMainLooper())
    private val network = Executors.newSingleThreadExecutor()

    private var pairing: JSONObject? = null // { pairId, code }
    private var watchState: JSONObject? = null // sunucudan gelen son görünüm
    private var offline = false
    private var busy = false
    private var visible = false
    private var notice: String? = null // sunucunun reddettiği serinin açıklaması
    private var savedEnd: JSONObject? = null // kısa süre gösterilen sonuç
    private var screenKey: Any? = null
    private var screen: View? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        pulse = PulseSensor(this) { (screen as? ShootScreen)?.bpm = pulse.current }
        render()
    }

    override fun onStart() {
        super.onStart()
        visible = true
        render()
        sync()
    }

    override fun onStop() {
        visible = false
        main.removeCallbacks(syncTask)
        pulse.stop()
        super.onStop()
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        network.shutdown()
        super.onDestroy()
    }

    // ---- Sunucuyla eşitleme --------------------------------------------------
    private val syncTask = Runnable { sync() }

    private fun syncIn(delayMs: Long) {
        main.removeCallbacks(syncTask)
        if (visible) main.postDelayed(syncTask, delayMs)
    }

    /** Aynı anda tek istek gider; her yanıt bir sonrakini zamanlar. */
    private fun sync() {
        if (busy || !visible) return
        val site = store.site
        val token = store.token
        val pairId = pairing?.getString("pairId")
        val end = store.pending.firstOrNull()
        val api = Api(site, token)
        busy = true
        network.execute {
            val outcome = runCatching {
                when {
                    token == null && pairId == null -> api.startPairing()
                    token == null -> api.pollPairing(pairId!!)
                    end != null -> api.submitEnd(end)
                    else -> api.state()
                }
            }
            main.post {
                busy = false
                // İstek sürerken site değiştirildiyse yanıt artık geçersiz
                if (site != store.site) return@post sync()
                outcome.fold(
                    onSuccess = { onReply(token, pairId, end, it) },
                    onFailure = { onError(token, end, it) },
                )
                render()
            }
        }
    }

    private fun onReply(token: String?, pairId: String?, end: JSONObject?, reply: JSONObject) {
        offline = false
        when {
            token == null && pairId == null -> {
                pairing = reply
                syncIn(3_000)
            }
            token == null -> {
                if (!reply.isNull("token")) {
                    store.token = reply.getString("token")
                    pairing = null
                    buzz(60)
                }
                syncIn(if (store.token == null) 3_000 else 0)
            }
            else -> {
                if (end != null) store.pending = store.pending.drop(1)
                watchState = reply
                syncIn(if (store.pending.isNotEmpty()) 0 else if (reply.isNull("card")) 4_000 else 15_000)
            }
        }
    }

    private fun onError(token: String?, end: JSONObject?, error: Throwable) {
        if (BuildConfig.DEBUG) Log.w("OKZAR", "İstek başarısız", error)
        when {
            error is ApiException && token == null -> {
                pairing = null // kodun süresi doldu
                syncIn(1_000)
            }
            error is ApiException && error.status == 401 -> {
                store.forgetPairing()
                watchState = null
                syncIn(0)
            }
            error is ApiException && end != null -> {
                store.pending = store.pending.drop(1)
                notice = error.message
                syncIn(0)
            }
            error is IOException || error is ApiException -> {
                offline = true
                syncIn(5_000)
            }
            else -> throw error
        }
    }

    // ---- Ekran seçimi ----------------------------------------------------------
    private fun render() {
        val state = watchState
        val card = state?.optJSONObject("card")
        val saved = savedEnd
        val message = notice
        when {
            store.token == null -> showPairing()
            message != null -> show("notice$message", keepOn = false) {
                MessageScreen(this, "KAYDEDİLEMEDİ", null, message, button = "TAMAM") {
                    notice = null
                    render()
                }
            }
            saved != null -> show(saved, keepOn = true) { savedScreen(saved) }
            state == null -> show("connecting$offline", keepOn = false) {
                MessageScreen(
                    this, "OKZAR", null,
                    if (offline) "Sunucuya ulaşılamıyor. Saatin internetini kontrol et, yeniden deniyorum."
                    else "Bağlanıyor. Sunucu uykudaysa bir dakika sürebilir.",
                )
            }
            card == null -> show("waiting${state.optString("reason")}", keepOn = false) {
                MessageScreen(
                    this, "HAZIR", null,
                    if (state.optString("reason") == "competition") "Müsabakada saat kapalı. Telefonda bir antrenman aç."
                    else "Telefonda antrenmanı başlat, burada kendiliğinden açılır.",
                    footer = state.getString("name"),
                )
            }
            else -> showCard(card, state.getBoolean("pulseConsent"))
        }
    }

    private fun showPairing() {
        val code = pairing?.getString("code")?.let { "${it.take(3)} ${it.drop(3)}" }
        val host = URI(store.site).host
        val canSwitch = store.sites.size > 1
        show("pairing$code$host$offline", keepOn = true) {
            MessageScreen(
                this,
                title = "SAATİ BAĞLA",
                value = code ?: "…",
                message = when {
                    offline -> "Sunucuya ulaşılamıyor. Saatin internetini kontrol et."
                    code == null -> "Kod alınıyor. Sunucu uykudaysa bir dakika sürebilir."
                    else -> "Kodu telefonda Profilim, Saatim bölümüne yaz."
                },
                footer = host.removeSuffix(".onrender.com") + if (canSwitch) "\nSiteyi değiştir" else "",
            ) {
                if (!canSwitch) return@MessageScreen
                store.site = store.sites[(store.sites.indexOf(store.site) + 1) % store.sites.size]
                pairing = null
                offline = false
                render()
                sync()
            }
        }
    }

    private fun showCard(card: JSONObject, pulseConsent: Boolean) {
        val cardId = card.getString("id")
        val waiting = store.pending.filter { it.getString("cardId") == cardId }
        val endsDone = card.getInt("endsCompleted") + waiting.size
        val target = card.getInt("targetEnds")
        val perEnd = card.getInt("arrowsPerEnd")
        val number = endsDone + 1

        if (target in 1..endsDone) {
            val total = card.getInt("totalScore") + waiting.sumOf { ScoreScreen.total(arrowsOf(it)) }
            show("done$total${waiting.size}", keepOn = false) {
                MessageScreen(
                    this, "TAMAMLANDI", "$total",
                    if (waiting.isEmpty()) "$endsDone seri kaydedildi." else "${waiting.size} seri gönderilmeyi bekliyor.",
                )
            }
            return
        }

        if (store.draft.cardId != cardId) store.draft = Draft(cardId)
        val draft = store.draft
        val measuring = pulseConsent && pulse.isAvailable && !draft.shootingDone && draft.shots.size < perEnd
        if (measuring && checkSelfPermission(Manifest.permission.BODY_SENSORS) != PackageManager.PERMISSION_GRANTED) {
            show("permission", keepOn = false) {
                MessageScreen(this, "NABIZ İZNİ", null, "Atış anındaki nabzını kaydetmek için saatte izin ver.", button = "DEVAM") {
                    requestPermissions(arrayOf(Manifest.permission.BODY_SENSORS), 1)
                }
            }
        } else if (measuring) {
            val shoot = show("shoot$cardId$number", keepOn = true) {
                ShootScreen(this, number, perEnd, onShot = ::recordShot, onSkip = {
                    store.draft = store.draft.copy(shootingDone = true)
                    render()
                })
            } as ShootScreen
            shoot.shotCount = draft.shots.size
            shoot.bpm = pulse.current
            shoot.note = if (waiting.isEmpty()) "" else "${waiting.size} seri bekliyor"
            if (visible) pulse.start()
        } else {
            val score = show("score$cardId$number", keepOn = true) {
                ScoreScreen(this, number, perEnd, onArrow = { value ->
                    buzz(20)
                    store.draft = store.draft.let { it.copy(arrows = it.arrows + value) }
                    render()
                }, onUndo = {
                    store.draft = store.draft.let { it.copy(arrows = it.arrows.dropLast(1)) }
                    render()
                }, onSave = { saveEnd(perEnd) })
            } as ScoreScreen
            score.arrows = draft.arrows
        }
    }

    /** Aynı ekran zaten açıksa yeniden kurmaz. */
    private fun show(key: Any, keepOn: Boolean, build: () -> View): View {
        if (key != screenKey) {
            pulse.stop()
            screenKey = key
            screen = build().also(::setContentView)
            if (keepOn) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        return screen!!
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        // İzin verilmezse bu seri nabızsız sürer
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_DENIED) {
            store.draft = store.draft.copy(shootingDone = true)
        }
        render()
    }

    // ---- Seri ------------------------------------------------------------------
    private fun recordShot() {
        buzz(40)
        store.draft = store.draft.let { it.copy(shots = it.shots + pulse.atShot()) }
        render()
    }

    private fun saveEnd(perEnd: Int) {
        val draft = store.draft
        if (draft.arrows.size != perEnd) return
        val end = JSONObject()
            .put("cardId", draft.cardId)
            .put("clientEndId", randomId())
            .put("arrows", JSONArray(draft.arrows))
            .put("shots", shotsJson(draft.shots))
        store.pending = store.pending + end
        store.draft = Draft(draft.cardId)
        savedEnd = end
        buzz(120)
        render()
        main.postDelayed({
            savedEnd = null
            render()
        }, 2_500)
        syncIn(0)
    }

    private fun savedScreen(end: JSONObject): View {
        val shots = end.getJSONArray("shots")
        val measured = (0 until shots.length()).filterNot(shots::isNull).map(shots::getInt)
        return MessageScreen(
            this, "SERİ KAYDEDİLDİ", "${ScoreScreen.total(arrowsOf(end))}",
            if (measured.isEmpty()) arrowsOf(end).joinToString("  ")
            else "Atış nabzın ortalama ${measured.average().toInt()}",
        )
    }

    private fun arrowsOf(end: JSONObject): List<String> =
        end.getJSONArray("arrows").let { list -> List(list.length()) { list.getString(it) } }

    private fun randomId(): String {
        val bytes = ByteArray(12).also(SecureRandom()::nextBytes)
        return bytes.joinToString("") { "%02x".format(it) }
    }

    private fun buzz(ms: Long) {
        getSystemService(Vibrator::class.java)!!
            .vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE))
    }
}

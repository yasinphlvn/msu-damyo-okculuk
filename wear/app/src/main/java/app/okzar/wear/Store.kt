package app.okzar.wear

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/** Girilmekte olan seri. Uygulama kapanıp açılsa da kaybolmaz. */
data class Draft(
    /** Kart; maçta kart ve set. Telefonda set ilerlerse yarım kalan giriş eskir. */
    val key: String = "",
    val shots: List<Int?> = emptyList(),
    val arrows: List<String> = emptyList(),
    val shootingDone: Boolean = false,
)

/** Saatte kalıcı duran bilgiler. */
class Store(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("okzar", Context.MODE_PRIVATE)

    val sites: List<String> = BuildConfig.SITES.split(",")

    var site: String
        get() = prefs.getString("site", null)?.takeIf { it in sites } ?: sites.first()
        set(value) = prefs.edit().putString("site", value).apply()

    var token: String?
        get() = prefs.getString("token", null)
        set(value) = prefs.edit().putString("token", value).apply()

    /** Sunucuya henüz ulaşmamış seriler, eskiden yeniye. */
    var pending: List<JSONObject>
        get() = JSONArray(prefs.getString("pending", "[]")).let { list -> List(list.length()) { list.getJSONObject(it) } }
        set(value) = prefs.edit().putString("pending", JSONArray(value).toString()).apply()

    var draft: Draft
        get() {
            val json = JSONObject(prefs.getString("draft", "{}")!!)
            val shots = json.optJSONArray("shots") ?: JSONArray()
            val arrows = json.optJSONArray("arrows") ?: JSONArray()
            return Draft(
                key = json.optString("key"),
                shots = List(shots.length()) { if (shots.isNull(it)) null else shots.getInt(it) },
                arrows = List(arrows.length()) { arrows.getString(it) },
                shootingDone = json.optBoolean("shootingDone"),
            )
        }
        set(value) {
            val json = JSONObject()
                .put("key", value.key)
                .put("shots", shotsJson(value.shots))
                .put("arrows", JSONArray(value.arrows))
                .put("shootingDone", value.shootingDone)
            prefs.edit().putString("draft", json.toString()).apply()
        }

    fun forgetPairing() {
        prefs.edit().remove("token").remove("pending").remove("draft").apply()
    }
}

fun shotsJson(shots: List<Int?>): JSONArray =
    JSONArray().also { list -> shots.forEach { list.put(it ?: JSONObject.NULL) } }

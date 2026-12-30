package app.okzar.wear

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONException
import org.json.JSONObject

/** Sunucunun bilerek verdiği ret. Ağ sorunları [IOException] olarak gelir. */
class ApiException(val status: Int, message: String) : Exception(message)

/** OKZAR sunucusundaki lib/watch.js uçları. Ana iş parçacığında çağrılmaz. */
class Api(private val site: String, private val token: String?) {

    fun startPairing(): JSONObject = request("POST", "/api/watch/pair/start", JSONObject())

    fun pollPairing(pairId: String): JSONObject =
        request("POST", "/api/watch/pair/poll", JSONObject().put("pairId", pairId))

    /** Sunucu, [seen] sürümünden farklı bir durum oluşana kadar yanıtı en çok 20 saniye bekletir. */
    fun state(seen: String?): JSONObject =
        request("GET", "/api/watch/state" + if (seen == null) "" else "?seen=$seen", null)

    fun rivals(): JSONObject = request("GET", "/api/watch/rivals", null)

    /** Düello daveti: invite, accept, decline veya cancel. */
    fun duel(action: String, key: String? = null, id: String? = null): JSONObject =
        request("POST", "/api/watch/duel", JSONObject().put("action", action).also { if (key != null) it.put(key, id) })

    /** Sıralı atışta okun atıldığını bildirir, süre rakibe geçer. */
    fun shot(clock: Clock): JSONObject =
        request("POST", "/api/watch/shot", JSONObject().put("clockId", clock.id).put("remainingMs", clock.remainingMs))

    /** Final Gecesi perdesindeki canlı nabız; sunucu saklamaz. */
    fun pulse(cardId: String, bpm: Int): JSONObject =
        request("POST", "/api/watch/pulse", JSONObject().put("cardId", cardId).put("bpm", bpm))

    fun submitEnd(end: JSONObject): JSONObject = request("POST", "/api/watch/end", end)

    private fun request(method: String, path: String, body: JSONObject?): JSONObject {
        val connection = URL(site + path).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = method
            connection.connectTimeout = 20_000
            connection.readTimeout = 90_000 // Render'ın ücretsiz sunucusu uykudan geç uyanır
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("X-Okzar-Watch", BuildConfig.VERSION_CODE.toString())
            if (token != null) connection.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            val status = connection.responseCode
            val stream = if (status < 400) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            val json = try {
                JSONObject(text)
            } catch (e: JSONException) {
                throw IOException("Beklenmeyen yanıt ($status)", e)
            }
            if (status >= 500 || status == 429) throw IOException(json.optString("error"))
            if (status >= 400) throw ApiException(status, json.optString("error"))
            return json
        } finally {
            connection.disconnect()
        }
    }
}

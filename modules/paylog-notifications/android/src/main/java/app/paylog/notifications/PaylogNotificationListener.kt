package app.paylog.notifications

import android.app.Notification
import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject

/**
 * 決済アプリの通知を受け取り、「金額（〇〇円）」が書かれたものだけを端末内に一時保存する。
 * - 対象アプリ以外の通知は一切読まない・保存しない
 * - 保存先はこのアプリ専用の領域（他のアプリからは読めない）
 * - PAYLOG を開いたときに JS 側が読み取り、家計簿に「仮登録」したら消す
 */
class PaylogNotificationListener : NotificationListenerService() {

  override fun onNotificationPosted(sbn: StatusBarNotification) {
    val service = TARGET_PACKAGES[sbn.packageName] ?: return
    val extras = sbn.notification?.extras ?: return
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
    val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
      ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString().orEmpty()
    if (!AMOUNT.containsMatchIn(title + text)) return

    NotificationQueue.add(
      applicationContext,
      JSONObject()
        .put("id", "${sbn.packageName}:${sbn.postTime}:${sbn.id}")
        .put("service", service)
        .put("title", title.take(200))
        .put("text", text.take(500))
        .put("postedAt", sbn.postTime),
    )
  }

  companion object {
    /**
     * 対象アプリ（パッケージ名 → サービス）
     * ⚠️ 実機で正しいパッケージ名か確認すること（Google Play の URL の id= の部分）
     */
    val TARGET_PACKAGES = mapOf(
      "jp.ne.paypay.android.app" to "paypay",
      "jp.co.rakuten.pay" to "rakuten",
    )
    private val AMOUNT = Regex("[0-9０-９][0-9０-９,，]*\\s*円")
  }
}

/** 端末内の一時保存キュー（最大500件） */
object NotificationQueue {
  private const val PREFS = "paylog_notifications"
  private const val KEY = "queue"
  private const val MAX = 500

  @Synchronized
  fun add(context: Context, item: JSONObject) {
    val arr = read(context)
    for (i in 0 until arr.length()) if (arr.getJSONObject(i).optString("id") == item.optString("id")) return
    arr.put(item)
    val trimmed = JSONArray()
    val start = maxOf(0, arr.length() - MAX)
    for (i in start until arr.length()) trimmed.put(arr.get(i))
    write(context, trimmed)
  }

  @Synchronized
  fun read(context: Context): JSONArray =
    try {
      JSONArray(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "[]"))
    } catch (e: Exception) {
      JSONArray()
    }

  @Synchronized
  fun remove(context: Context, ids: Set<String>) {
    val arr = read(context)
    val kept = JSONArray()
    for (i in 0 until arr.length()) {
      val o = arr.getJSONObject(i)
      if (o.optString("id") !in ids) kept.put(o)
    }
    write(context, kept)
  }

  private fun write(context: Context, arr: JSONArray) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, arr.toString()).apply()
  }
}

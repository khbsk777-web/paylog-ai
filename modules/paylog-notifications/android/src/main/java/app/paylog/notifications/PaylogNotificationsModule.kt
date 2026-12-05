package app.paylog.notifications

import android.content.ComponentName
import android.content.Intent
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class PaylogNotificationsModule : Module() {
  private val context
    get() = requireNotNull(appContext.reactContext) { "Android context がありません" }

  override fun definition() = ModuleDefinition {
    Name("PaylogNotifications")

    /** 「通知へのアクセス」が許可されているか */
    Function("isPermissionGranted") {
      val enabled = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners").orEmpty()
      val me = ComponentName(context, PaylogNotificationListener::class.java)
      enabled.split(":").any { ComponentName.unflattenFromString(it) == me }
    }

    /** 端末の「通知へのアクセス」設定画面を開く */
    Function("openPermissionSettings") {
      val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
    }

    /** 保存されている支払い通知を取り出す */
    Function("getPending") {
      val arr = NotificationQueue.read(context)
      (0 until arr.length()).map { i ->
        val o = arr.getJSONObject(i)
        mapOf(
          "id" to o.optString("id"),
          "service" to o.optString("service"),
          "title" to o.optString("title"),
          "text" to o.optString("text"),
          "postedAt" to o.optLong("postedAt").toDouble(),
        )
      }
    }

    /** 家計簿に反映した通知を消す */
    Function("removePending") { ids: List<String> ->
      NotificationQueue.remove(context, ids.toSet())
    }
  }
}

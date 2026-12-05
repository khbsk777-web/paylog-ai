// 毎月1日 20:00 に「PayPayのCSVを取り込みましょう」とお知らせ（端末内の通知・サーバー不要）
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

const ID = 'paylog-monthly-csv';
const CHANNEL = 'reminders';
export const reminderSupported = Platform.OS !== 'web';

export async function isReminderOn(): Promise<boolean> {
  if (!reminderSupported) return false;
  const list = await Notifications.getAllScheduledNotificationsAsync();
  return list.some((n) => n.identifier === ID);
}

/** 戻り値：オンにできたか（通知が許可されなければ false） */
export async function setReminder(on: boolean): Promise<boolean> {
  if (!reminderSupported) return false;
  await Notifications.cancelScheduledNotificationAsync(ID).catch(() => {});
  if (!on) return false;

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: '取り込みのお知らせ',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  let { granted } = await Notifications.getPermissionsAsync();
  if (!granted) granted = (await Notifications.requestPermissionsAsync()).granted;
  if (!granted) return false;

  await Notifications.scheduleNotificationAsync({
    identifier: ID,
    content: {
      title: 'PAYLOG AI',
      body: '先月分のPayPay取引履歴（CSV）を取り込みましょう。1分で終わります。',
      data: { url: '/import' },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.MONTHLY,
      day: 1,
      hour: 20,
      minute: 0,
      channelId: CHANNEL,
    },
  });
  return true;
}

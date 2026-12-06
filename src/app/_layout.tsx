import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ConfirmHost } from '@/components/ConfirmHost';
import { DataProvider } from '@/lib/DataContext';
import { useTheme } from '@/lib/theme';

function Root() {
  const t = useTheme();

  // お知らせをタップしたら「取り込み」画面を開く
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = Notifications.addNotificationResponseReceivedListener((res) => {
      const url = res.notification.request.content.data?.url;
      if (url === '/import') router.push('/import');
    });
    return () => sub.remove();
  }, []);
  return (
    <>
      <StatusBar style="auto" />
      <Stack
        screenOptions={{
          headerShadowVisible: false,
          headerStyle: { backgroundColor: t.bg },
          headerTintColor: t.text,
          contentStyle: { backgroundColor: t.bg },
          headerBackTitle: '戻る',
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="mfa" options={{ title: '二段階認証' }} />
        <Stack.Screen name="tx/[id]" options={{ title: '取引の詳細' }} />
        <Stack.Screen name="rakuten-setup" options={{ title: '楽天ペイの自動取り込み' }} />
        <Stack.Screen name="gmail-script" options={{ title: 'Gmailから自動取り込み' }} />
        <Stack.Screen name="screenshot-import" options={{ title: '履歴のスクショから読み取り' }} />
        <Stack.Screen name="privacy" options={{ title: 'プライバシーポリシー' }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <DataProvider>
        <Root />
        <ConfirmHost />
      </DataProvider>
    </SafeAreaProvider>
  );
}

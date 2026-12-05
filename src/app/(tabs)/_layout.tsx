import { Redirect, Tabs } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { Icon } from '@/components/ui';
import { useData } from '@/lib/DataContext';
import { useTheme } from '@/lib/theme';

export default function TabsLayout() {
  const t = useTheme();
  const { ready, session, needsMfa, signedIn } = useData();

  if (!ready)
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.bg }}>
        <ActivityIndicator />
      </View>
    );
  if (!signedIn) return <Redirect href={session && needsMfa ? '/mfa' : '/login'} />;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: t.accent,
        tabBarInactiveTintColor: t.faint,
        tabBarStyle: { backgroundColor: t.bg, borderTopColor: t.line, height: 84, paddingTop: 6 },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'ホーム', tabBarIcon: ({ color }) => <Icon name="home" color={String(color)} /> }} />
      <Tabs.Screen name="history" options={{ title: '履歴', tabBarIcon: ({ color }) => <Icon name="list" color={String(color)} /> }} />
      <Tabs.Screen name="import" options={{ title: '取り込み', tabBarIcon: ({ color }) => <Icon name="plus" color={String(color)} size={28} /> }} />
      <Tabs.Screen name="analysis" options={{ title: '分析', tabBarIcon: ({ color }) => <Icon name="chart" color={String(color)} /> }} />
      <Tabs.Screen name="settings" options={{ title: '設定', tabBarIcon: ({ color }) => <Icon name="gear" color={String(color)} /> }} />
    </Tabs>
  );
}

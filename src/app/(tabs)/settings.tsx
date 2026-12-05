// 設定：アカウント・二段階認証・AI・書き出し・全データ削除・プライバシー
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';
import { Button, Card, Divider, SectionTitle, Screen, T } from '@/components/ui';
import { confirm } from '@/lib/confirm';
import { useData } from '@/lib/DataContext';
import { setClaudeAiEnabled } from '@/lib/ai';
import { shareCsv } from '@/lib/exportCsv';
import { isReminderOn, reminderSupported, setReminder } from '@/lib/reminder';
import { isCloudEnabled, supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';

export default function Settings() {
  const t = useTheme();
  const { session, store, txs, reload, mode, claudeStore } = useData();
  const aiSwitchable = mode === 'cloud' || mode === 'claude';
  const [mfaOn, setMfaOn] = useState(false);
  const [aal2, setAal2] = useState(false);
  const [aiOn, setAiOn] = useState(true);
  const [msg, setMsg] = useState('');
  const [reminderOn, setReminderOn] = useState(false);

  useEffect(() => {
    isReminderOn().then(setReminderOn).catch(() => {});
  }, []);

  const [gmailOn, setGmailOn] = useState(false);
  useEffect(() => {
    claudeStore
      ?.getPrefs()
      .then((p) => {
        setAiOn(p.aiEnabled);
        setGmailOn(p.gmailSync);
      })
      .catch(() => {});
  }, [claudeStore]);

  useEffect(() => {
    (async () => {
      if (!supabase || !session) return;
      const { data } = await supabase.auth.mfa.listFactors();
      setMfaOn(!!data?.totp?.some((f) => f.status === 'verified'));
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      setAal2(aal?.currentLevel === 'aal2');
      const { data: p } = await supabase.from('profiles').select('ai_enabled').single();
      if (p) setAiOn(p.ai_enabled);
    })();
  }, [session]);

  /** 重要な操作の前に二段階認証を必須にする */
  function needStrongAuth(): boolean {
    if (!isCloudEnabled) return false;
    if (!mfaOn || !aal2) {
      setMsg('この操作には二段階認証が必要です。先に二段階認証を設定・確認してください。');
      router.push('/mfa');
      return true;
    }
    return false;
  }

  async function exportData() {
    if (needStrongAuth()) return;
    try {
      const m = await shareCsv(await store.exportAll());
      if (m) setMsg(m);
    } catch (e) {
      setMsg(`書き出しに失敗しました：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function deleteAll() {
    if (needStrongAuth()) return;
    const ok = await confirm(
      isCloudEnabled ? 'アカウントと全データを削除' : '全データを削除',
      '取引・学習したカテゴリ・設定がすべて消え、元に戻せません。必要なら先に「データを書き出す」をしてください。',
      '削除する',
    );
    if (!ok) return;
    try {
      await store.clearAll();
      if (supabase) await supabase.auth.signOut();
      await reload();
      setMsg('削除しました。');
    } catch (e) {
      setMsg(`削除に失敗しました：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function toggleAi(v: boolean) {
    setAiOn(v);
    if (supabase && session) await supabase.from('profiles').update({ ai_enabled: v }).eq('user_id', session.user.id);
    if (claudeStore) {
      setClaudeAiEnabled(v);
      await claudeStore.setPrefs({ aiEnabled: v }).catch(() => setMsg('設定を保存できませんでした。'));
    }
  }

  const Row = ({ label, value, onPress }: { label: string; value?: string; onPress?(): void }) => (
    <View style={{ flexDirection: 'row', paddingVertical: 14 }}>
      <T style={{ flex: 1 }} onPress={onPress}>{label}</T>
      {value !== undefined && <T color={t.sub}>{value}</T>}
    </View>
  );

  return (
    <Screen>
      <T size={26} weight="700">設定</T>
      {!!msg && (
        <Card style={{ marginTop: 14 }}>
          <T size={13}>{msg}</T>
        </Card>
      )}

      <SectionTitle>アカウント</SectionTitle>
      <Card style={{ paddingVertical: 2 }}>
        {isCloudEnabled ? (
          <>
            <Row label="メールアドレス" value={session?.user.email ?? ''} />
            <Divider />
            <Row label="二段階認証" value={mfaOn ? (aal2 ? 'オン（確認済み）' : 'オン') : 'オフ（おすすめ：オン）'} onPress={() => router.push('/mfa')} />
            <Divider />
            <Row label="ログアウト" onPress={() => supabase?.auth.signOut()} />
          </>
        ) : (
          <Row label="保存場所" value={mode === 'claude' ? 'Claude（本人だけが見られる領域）' : 'この端末のみ（ローカルモード）'} />
        )}
      </Card>

      <SectionTitle>AI</SectionTitle>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <T style={{ flex: 1 }}>AI分析を使う</T>
          <Switch value={aiSwitchable && aiOn} onValueChange={toggleAi} disabled={!aiSwitchable} />
        </View>
        <T size={12} color={t.sub} style={{ marginTop: 8, lineHeight: 18 }}>
          {mode === 'claude'
            ? 'オンのとき、カテゴリ分類と分析のために「カテゴリ別の合計」と「店名・金額」だけを Claude に送ります（ご自身のClaude利用枠を少し使います）。'
            : 'オンのとき、分析のために「カテゴリ別の合計」と「店名・金額」だけを外部のAI（Google Gemini）に送ります。'}
        </T>
      </Card>

      {reminderSupported && (
        <>
          <SectionTitle>お知らせ</SectionTitle>
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <T style={{ flex: 1 }}>毎月1日にCSV取り込みをお知らせ</T>
              <Switch
                value={reminderOn}
                onValueChange={async (v) => {
                  const ok = await setReminder(v);
                  setReminderOn(ok);
                  if (v && !ok) setMsg('通知が許可されていないため、お知らせをオンにできませんでした。端末の設定で通知を許可してください。');
                }}
              />
            </View>
          </Card>
        </>
      )}

      {mode === 'claude' && (
        <>
          <SectionTitle>GMAIL（楽天ペイ）</SectionTitle>
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <T style={{ flex: 1 }}>開くたびにGmailから自動で取り込む</T>
              <Switch
                value={gmailOn}
                onValueChange={async (v) => {
                  if (v) return router.push('/import'); // オンは取り込み画面のボタンから（初回の取り込みと許可のため）
                  setGmailOn(false);
                  await claudeStore?.setPrefs({ gmailSync: false }).catch(() => setMsg('設定を保存できませんでした。'));
                }}
              />
            </View>
            <T size={12} color={t.sub} style={{ marginTop: 8, lineHeight: 18 }}>
              読むのは楽天ペイ（no-reply@pay.rakuten.co.jp）からの支払い・取消メールだけです。Gmailの接続そのものは claude.ai の設定から解除できます。
            </T>
          </Card>
        </>
      )}

      <SectionTitle>表示</SectionTitle>
      <Card>
        <Row label="ダークモード" value="端末の設定に合わせる" />
      </Card>

      <SectionTitle>データ（{txs.length}件）</SectionTitle>
      <Card>
        <Button kind="ghost" title="データを書き出す（CSV）" onPress={exportData} />
        <Button kind="danger" title={isCloudEnabled ? 'アカウントと全データを削除' : '全データを削除'} onPress={deleteAll} />
      </Card>

      <Card>
        <Row label="プライバシーポリシー ›" onPress={() => router.push('/privacy')} />
      </Card>
      <T size={11} color={t.faint} style={{ textAlign: 'center' }}>PAYLOG AI v0.6.0</T>
    </Screen>
  );
}

// Gmailからの自動取り込み（Googleの自動スクリプト）の設定：3ステップ
//  ① 二段階認証（まだの人だけ）→ ② コピーしてGoogleを開く → ③ Google側で貼り付け・実行・許可
// 接続できたかは自動で確認（スクリプトから最初の受信があれば「接続できました」）
import * as Clipboard from 'expo-clipboard';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { Button, Card, Screen, T } from '@/components/ui';
import { confirm } from '@/lib/confirm';
import { useData } from '@/lib/DataContext';
import { buildGasScript } from '@/lib/gasScript';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';

const SCRIPT_NEW = 'https://script.google.com/home/projects/create';
/** この日時より前に作ったスクリプトは、楽天ペイ（オンライン決済）のメールを探さない古い版 */
const SCRIPT_UPDATED_AT = '2026-12-06T03:30:00Z';
const fmt = (s?: string | null) => (s ? new Date(s).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }) : '—');
type Info = { created_at: string; last_used_at: string | null } | null;

export default function GmailScript() {
  const t = useTheme();
  const { reload } = useData();
  const [aal2, setAal2] = useState<boolean | null>(null);
  const [info, setInfo] = useState<Info>(null);
  const [loaded, setLoaded] = useState(false);
  const [script, setScript] = useState('');
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const issuing = useRef(false);

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data: a } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    setAal2(a?.currentLevel === 'aal2');
    const { data } = await supabase.from('ingest_tokens').select('created_at, last_used_at').maybeSingle();
    setInfo(data ?? null);
    setLoaded(true);
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const issue = useCallback(async () => {
    if (!supabase || issuing.current) return;
    issuing.current = true;
    setBusy(true);
    setMsg('');
    const { data, error } = await supabase.rpc('rotate_ingest_token');
    setBusy(false);
    issuing.current = false;
    if (error) return setMsg(`準備できませんでした：${error.message}`);
    setScript(buildGasScript(String(data), process.env.EXPO_PUBLIC_SUPABASE_URL ?? ''));
    setCopied(false);
    load();
  }, [load]);

  // 二段階認証が済んでいて、まだ一度も設定していなければ、スクリプトを自動で用意する
  useEffect(() => {
    if (loaded && aal2 && !info && !script) issue();
  }, [loaded, aal2, info, script, issue]);

  // スクリプトを用意したら、接続できたか5秒ごとに確認する
  const connected = !!info?.last_used_at;
  useEffect(() => {
    if (!script || connected) return;
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [script, connected, load]);
  useEffect(() => {
    if (connected) reload();
  }, [connected, reload]);

  async function remake() {
    if (!(await confirm('スクリプトを作り直しますか？', '作り直すと、前に入れたスクリプトは動かなくなります。', '作り直す'))) return;
    issue();
  }

  async function revoke() {
    if (!supabase || !(await confirm('自動取り込みを止めますか？', 'Googleのスクリプトは動かなくなります。', '止める'))) return;
    const { error } = await supabase.rpc('revoke_ingest_token');
    if (error) setMsg(`止められませんでした：${error.message}`);
    else {
      setScript('');
      setMsg('止めました。');
      load();
    }
  }

  const copy = () =>
    Clipboard.setStringAsync(script)
      .then(() => setCopied(true))
      .catch(() => setMsg('コピーできませんでした。もう一度押してください。'));

  const Step = ({ n, title, done, children }: { n: number; title: string; done?: boolean; children?: React.ReactNode }) => (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: done ? t.good : t.gold, alignItems: 'center', justifyContent: 'center' }}>
          <T size={13} weight="700" color="#fff">{done ? '✓' : n}</T>
        </View>
        <T weight="600" style={{ flex: 1 }}>{title}</T>
      </View>
      {children}
    </Card>
  );

  if (!loaded) return <Screen><T color={t.sub}>読み込み中…</T></Screen>;

  // 接続済みの画面
  if (connected && !script) {
    return (
      <Screen>
        <Card style={{ borderColor: t.good }}>
          <T weight="700" color={t.good}>✓ 楽天ペイとつながっています</T>
          <T size={13} color={t.sub} style={{ marginTop: 6, lineHeight: 20 }}>
            10分ごとに、Gmailに届いた楽天ペイのメールとPayPay通知メールを自動で登録しています。{'\n'}最後に受け取った時刻：{fmt(info?.last_used_at)}
          </T>
        </Card>
        {info && info.created_at < SCRIPT_UPDATED_AT && (
          <Card style={{ borderColor: t.gold }}>
            <T weight="700">スクリプトの更新をお願いします</T>
            <T size={13} color={t.sub} style={{ marginTop: 6, lineHeight: 20 }}>
              楽天ペイ（オンライン決済）の支払いも取り込めるようになりました。下の「スクリプトを作り直す」を押し、Googleのスクリプトを貼り替えて「start」を実行してください（1回だけ）。
            </T>
          </Card>
        )}
        <Card>
          <Button kind="ghost" title="スクリプトを作り直す" onPress={remake} />
          <Button kind="ghost" title="自動取り込みを止める" onPress={revoke} />
        </Card>
        {!!msg && <T size={13}>{msg}</T>}
      </Screen>
    );
  }

  return (
    <Screen>
      <T size={13} color={t.sub} style={{ lineHeight: 20 }}>
        3ステップ・約3分で、楽天ペイの支払いがGmailから自動で記録されるようになります（アプリを開かなくても10分ごとに記録）。
      </T>

      <Step n={1} title="二段階認証をオンにする" done={!!aal2}>
        {!aal2 && (
          <>
            <T size={13} color={t.sub} style={{ marginTop: 8, lineHeight: 20 }}>
              安全のため最初に1回だけ必要です。iPhoneなら「パスワード」アプリにワンタップで登録できます。
            </T>
            <Button title="二段階認証をオンにする" onPress={() => router.push('/mfa?next=/gmail-script' as never)} />
          </>
        )}
      </Step>

      <Step n={2} title="コピーしてGoogleを開く" done={copied}>
        {aal2 && (
          <>
            {busy && <T size={13} color={t.sub} style={{ marginTop: 8 }}>あなた専用のスクリプトを用意しています…</T>}
            {!script && info && !busy && (
              <>
                <T size={13} color={t.sub} style={{ marginTop: 8 }}>前に作ったスクリプトがあります。まだ接続できていなければ、作り直してください。</T>
                <Button title="スクリプトを作り直す" onPress={remake} />
              </>
            )}
            {!!script && (
              Platform.OS === 'web' ? (
                <Text
                  accessibilityRole="link"
                  // @ts-expect-error react-native-web のみ
                  href={SCRIPT_NEW}
                  hrefAttrs={{ target: '_blank', rel: 'noopener' }}
                  onPress={copy}
                  style={{ marginTop: 12, paddingVertical: 14, borderRadius: 14, backgroundColor: t.text, color: t.bg, textAlign: 'center', fontWeight: '700', fontSize: 15 }}
                >
                  {copied ? 'コピー済み ✓ もう一度Googleを開く' : 'コピーしてGoogleを開く'}
                </Text>
              ) : (
                <Button title={copied ? 'コピーしました ✓' : 'スクリプトをコピー'} onPress={copy} />
              )
            )}
            {!!script && (
              <T size={11} color={t.faint} style={{ marginTop: 8 }}>
                ※ PAYLOG AIとつないだGmailのGoogleアカウントで開いてください。スクリプトの中の合言葉は他の人に見せないでください。
              </T>
            )}
          </>
        )}
      </Step>

      <Step n={3} title="Googleの画面で、貼り付けて実行" done={connected}>
        {!!script && (
          <>
            {[
              '最初から入っている文字を全部消して、貼り付け → 保存（フロッピーのマーク）',
              '上の［実行］の左の選び欄を「start」にして［実行］',
              '［権限を確認］→ 自分のアカウント →［詳細］→「（無題のプロジェクト）に移動」→［許可］',
            ].map((s, i) => (
              <View key={i} style={{ flexDirection: 'row', marginTop: 10 }}>
                <T size={13} color={t.gold} weight="700" style={{ width: 18 }}>・</T>
                <T size={13} style={{ flex: 1, lineHeight: 20 }}>{s}</T>
              </View>
            ))}
            <T size={11} color={t.faint} style={{ marginTop: 8, lineHeight: 16 }}>
              ※ 自分で作ったスクリプトなので、Googleが「確認されていません」と表示します。中身はこのアプリが作ったものです。
            </T>
            <View style={{ marginTop: 12, padding: 12, borderRadius: 10, backgroundColor: t.surface }}>
              <T size={13} weight="600">{connected ? '✓ 接続できました！ 楽天ペイの支払いを取り込みました。' : '接続を待っています…（このページはそのままでOK）'}</T>
            </View>
            {connected && <Button title="ホームを見る" onPress={() => router.replace('/')} />}
          </>
        )}
      </Step>

      {!!msg && <T size={13} style={{ marginTop: 8 }}>{msg}</T>}
      <T size={11} color={t.faint} style={{ marginTop: 8, lineHeight: 16 }}>
        ・スクリプトはあなたのGoogleアカウントの中だけで動き、楽天ペイのメールと「PAYLOG PayPay通知」だけを送ります。{'\n'}
        ・同じメールは2回登録しません。メール本文は保存せず、日時・お店・金額だけを保存します。
      </T>
    </Screen>
  );
}

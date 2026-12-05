// Gmailからの自動取り込み（Googleの自動スクリプト）の設定
// 楽天ペイのメールと、iPhoneのショートカットが送る「PAYLOG PayPay通知」を、10分ごとに自動で登録する
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { Button, Card, Divider, Screen, T } from '@/components/ui';
import { confirm } from '@/lib/confirm';
import { buildGasScript } from '@/lib/gasScript';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';

const SCRIPT_NEW = 'https://script.google.com/home/projects/create';
const fmt = (s?: string | null) => (s ? new Date(s).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }) : '—');

export default function GmailScript() {
  const t = useTheme();
  const [info, setInfo] = useState<{ created_at: string; last_used_at: string | null } | null>(null);
  const [script, setScript] = useState('');
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase.from('ingest_tokens').select('created_at, last_used_at').maybeSingle();
    setInfo(data ?? null);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function issue() {
    if (!supabase) return;
    if (info && !(await confirm('スクリプトを作り直しますか？', '作り直すと、前に作ったスクリプトは動かなくなります。', '作り直す'))) return;
    setBusy(true);
    setMsg('');
    const { data, error } = await supabase.rpc('rotate_ingest_token');
    setBusy(false);
    if (error) {
      if (/二段階認証/.test(error.message)) {
        setMsg('安全のため、この設定には二段階認証が必要です。先に二段階認証を設定してください。');
        router.push('/mfa');
      } else setMsg(`作れませんでした：${error.message}`);
      return;
    }
    setScript(buildGasScript(String(data), process.env.EXPO_PUBLIC_SUPABASE_URL ?? ''));
    setCopied(false);
    load();
  }

  async function revoke() {
    if (!supabase || !(await confirm('自動取り込みを止めますか？', 'Googleのスクリプトは動かなくなります。', '止める'))) return;
    const { error } = await supabase.rpc('revoke_ingest_token');
    if (error) setMsg(`止められませんでした：${error.message}`);
    else {
      setScript('');
      setMsg('止めました。Googleのスクリプトも「stop」を実行するか、削除してください。');
      load();
    }
  }

  const steps = [
    '下の「スクリプトを作る」→「スクリプトをコピー」を押します。',
    '「Googleスクリプトを開く」を押し、PAYLOG AI とつないだGmailのGoogleアカウントで開きます（新しいプロジェクトができます）。',
    '最初から入っている文字をすべて消して、コピーしたスクリプトを貼り付け、保存（フロッピーのマーク）を押します。',
    '上の［実行］の左にある関数の選び欄で「start」を選び、［実行］を押します。',
    '「承認が必要です」→［権限を確認］→ 自分のアカウント →［詳細］→「（プロジェクト名）に移動」→［許可］。※自分で作ったスクリプトなので、Googleが確認画面を出します。',
    '下の「実行ログ」に「送信しました」と出たら完了です。以後、10分ごとに自動で取り込みます（アプリを開かなくても記録されます）。',
  ];

  return (
    <Screen>
      <T size={13} color={t.sub} style={{ lineHeight: 20 }}>
        あなたのGmailに、無料の小さな自動スクリプト（Google Apps Script）を1回入れるだけで、次のメールを10分ごとに自動で登録します。{'\n'}
        ・楽天ペイの「お支払い完了」「ご利用内容確認」「取消」{'\n'}
        ・iPhoneのショートカットが送る「PAYLOG PayPay通知」
      </T>

      <Card style={{ marginTop: 14 }}>
        <T weight="600">今の状態</T>
        <T size={13} color={t.sub} style={{ marginTop: 6, lineHeight: 20 }}>
          {info ? `設定済み（作成：${fmt(info.created_at)}）\n最後に受け取った時刻：${fmt(info.last_used_at)}` : 'まだ設定していません'}
        </T>
      </Card>

      <Card>
        {steps.map((s, i) => (
          <View key={i} style={{ flexDirection: 'row', marginTop: i ? 10 : 0 }}>
            <T weight="700" color={t.gold} style={{ width: 22 }}>{i + 1}</T>
            <T size={13} style={{ flex: 1, lineHeight: 20 }}>{s}</T>
          </View>
        ))}
        <Divider />
        <Button title={busy ? '作成中…' : info ? 'スクリプトを作り直す' : 'スクリプトを作る'} disabled={busy} onPress={issue} />
        {!!script && (
          <>
            <Button
              title={copied ? 'コピーしました ✓' : 'スクリプトをコピー'}
              onPress={() => Clipboard.setStringAsync(script).then(() => setCopied(true)).catch(() => setMsg('コピーできませんでした。下の文字を長押しで選んでコピーしてください。'))}
            />
            <T size={11} color={t.bad} style={{ marginTop: 6 }}>
              ※ スクリプトの中の合言葉は、この画面を閉じると二度と表示されません。他の人に見せないでください。
            </T>
            <View style={{ marginTop: 8, maxHeight: 160, overflow: 'hidden', borderRadius: 10, backgroundColor: t.surface, padding: 10 }}>
              <T size={10} color={t.sub} selectable>{script}</T>
            </View>
          </>
        )}
        {Platform.OS === 'web' ? (
          <Text
            accessibilityRole="link"
            // @ts-expect-error react-native-web のみ
            href={SCRIPT_NEW}
            hrefAttrs={{ target: '_blank', rel: 'noopener' }}
            style={{ marginTop: 10, paddingVertical: 13, borderRadius: 14, borderWidth: 1, borderColor: t.line, textAlign: 'center', fontWeight: '600', fontSize: 15, color: t.text }}
          >
            Googleスクリプトを開く
          </Text>
        ) : null}
      </Card>

      {!!msg && <T size={13} style={{ marginTop: 8 }}>{msg}</T>}

      {info && (
        <Card>
          <Button kind="ghost" title="自動取り込みを止める" onPress={revoke} />
        </Card>
      )}

      <T size={11} color={t.faint} style={{ marginTop: 8, lineHeight: 16 }}>
        ・スクリプトはあなたのGoogleアカウントの中だけで動き、上の2種類のメールだけをPAYLOG AIに送ります。{'\n'}
        ・同じメールは2回登録しません。メール本文は保存せず、日時・お店・金額だけを保存します。{'\n'}
        ・楽天ペイのメールは、なりすまし判定（DKIM）に合格しなかったものを「要確認」にします。
      </T>
    </Screen>
  );
}

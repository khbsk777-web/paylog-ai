// 取り込み：PayPay CSV（登録前にプレビュー）／楽天ペイの自動取り込み設定
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform, Text, View } from 'react-native';
import { Button, Card, Divider, SectionTitle, ServiceBadge, Screen, T, TxRow } from '@/components/ui';
import { parsePaypayCsv } from '@/lib/core/paypayCsv';
import type { ParseResult } from '@/lib/core/types';
import { useData } from '@/lib/DataContext';
import { aiCategorize } from '@/lib/ai';
import { applyAiCategories, commitImport, previewImport, type ImportPreview } from '@/lib/importer';
import { notificationPermissionGranted, notificationsSupported, openNotificationSettings } from '@/lib/notificationSync';
import { isCloudEnabled } from '@/lib/supabase';
import * as Clipboard from 'expo-clipboard';
import { confirm } from '@/lib/confirm';
import { RELAY_SUBJECT, RELAY_SUBJECT_RAKUTEN } from '@/lib/core/notification';
import { APPS, openApp, type AppKey } from '@/lib/openApp';
import { makeSampleDrafts } from '@/lib/sample';
import { useTheme } from '@/lib/theme';

async function readPicked(asset: DocumentPicker.DocumentPickerAsset): Promise<string> {
  if (Platform.OS === 'web') return (await fetch(asset.uri)).text();
  return new File(asset.uri).text();
}

export default function Import() {
  const t = useTheme();
  const { store, txs, reload, mode, claudeStore, gmailNote, gmailBusy, syncGmail } = useData();
  const [gmailOn, setGmailOn] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showRakutenGuide, setShowRakutenGuide] = useState(false);
  const [copiedRakuten, setCopiedRakuten] = useState(false);
  const [openNote, setOpenNote] = useState('');
  const tryOpen = (key: AppKey) =>
    openApp(key).then((ok) => setOpenNote(ok ? '' : 'うまく開けませんでした。ホーム画面からアプリを開いてください。'));
  const [lastSync, setLastSync] = useState<string | undefined>();
  const refreshGmailState = useCallback(async () => {
    const p = await claudeStore?.getPrefs().catch(() => null);
    setGmailOn(!!p?.gmailSync);
    setLastSync(p?.gmailLastSync);
  }, [claudeStore]);
  useEffect(() => {
    refreshGmailState();
  }, [refreshGmailState, gmailBusy]);
  const [parsed, setParsed] = useState<ParseResult | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [granted, setGranted] = useState(notificationPermissionGranted());

  // 設定画面から戻ってきたら、許可されたか確認し直す
  useEffect(() => {
    if (!notificationsSupported) return;
    const sub = AppState.addEventListener('change', (s) => s === 'active' && setGranted(notificationPermissionGranted()));
    return () => sub.remove();
  }, []);

  async function pick() {
    setMsg('');
    setPreview(null);
    const res = await DocumentPicker.getDocumentAsync({ type: ['text/csv', 'text/comma-separated-values', 'text/plain', '*/*'], copyToCacheDirectory: true });
    if (res.canceled) return;
    const asset = res.assets[0];
    if ((asset.size ?? 0) > 10 * 1024 * 1024) return setMsg('ファイルが大きすぎます（10MBまで）。');
    try {
      const text = await readPicked(asset);
      const p = parsePaypayCsv(text);
      setParsed(p);
      if (p.drafts.length === 0) return setMsg(p.warnings[0] ?? '取り込める支払いがありませんでした。');
      const pv = await previewImport(store, p.drafts, txs);
      setPreview(pv);
      // 辞書で分からなかった店は、AIで分類（クラウド版のみ・失敗しても続行）
      if (pv.unknownMerchants.length > 0) {
        const ai = await aiCategorize(pv.unknownMerchants);
        if (Object.keys(ai).length > 0) setPreview({ ...pv, ready: applyAiCategories(pv.ready, ai) });
      }
    } catch (e) {
      setMsg(`ファイルを読めませんでした：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function commit() {
    if (!preview) return;
    setBusy(true);
    try {
      const n = await commitImport(store, preview);
      await reload();
      const r = preview.replacePendingIds.length;
      setMsg(`${n}件を登録しました。${r > 0 ? `（通知で仮登録していた${r}件を確定に置き換えました）` : ''}`);
      setPreview(null);
      setParsed(null);
    } catch (e) {
      setMsg(`登録に失敗しました：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <T size={26} weight="700">取り込み</T>

      <SectionTitle>PAYPAY</SectionTitle>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <ServiceBadge service="paypay" />
          <T weight="600">取引履歴CSVを取り込む</T>
        </View>
        <T size={13} color={t.sub} style={{ marginTop: 10, lineHeight: 20 }}>
          PayPayアプリ →［取引履歴］→ 右上［取引履歴のダウンロード］→ 期間を選んで申請 → 届いたファイルを保存して、ここで選んでください。{'\n'}
          ※取消された取引はCSVに入りません。
        </T>
        <Button title="CSVファイルを選ぶ" onPress={pick} />
      </Card>

      {!!msg && (
        <Card>
          <T>{msg}</T>
        </Card>
      )}

      {preview && parsed && (
        <Card>
          <T weight="700">登録前の確認</T>
          <View style={{ flexDirection: 'row', marginTop: 12 }}>
            {[
              ['新しく登録', preview.ready.length],
              ['登録済み(重複)', preview.result.duplicates.length],
              ['重複かも', preview.result.maybeDuplicates.length],
              ['対象外', parsed.skipped.length],
            ].map(([label, n]) => (
              <View key={String(label)} style={{ flex: 1 }}>
                <T size={20} weight="700">{n}</T>
                <T size={11} color={t.sub}>{label}</T>
              </View>
            ))}
          </View>
          {parsed.warnings.map((w) => (
            <T key={w} size={12} color={t.gold} style={{ marginTop: 8 }}>⚠ {w}</T>
          ))}
          {preview.result.maybeDuplicates.length > 0 && (
            <T size={12} color={t.sub} style={{ marginTop: 8 }}>
              「重複かも」は登録しません。別の支払いだった場合は、あとで履歴から手入力できます。
            </T>
          )}
          {preview.ready.slice(0, 5).map((x, i) => (
            <View key={x.id}>
              {i === 0 ? <View style={{ height: 8 }} /> : <Divider />}
              <TxRow tx={x} />
            </View>
          ))}
          {preview.ready.length > 5 && <T size={12} color={t.sub}>ほか{preview.ready.length - 5}件</T>}
          <Button title={busy ? '登録中…' : `${preview.ready.length}件を登録する`} onPress={commit} disabled={busy || preview.ready.length === 0} />
          <Button kind="ghost" title="やめる" onPress={() => setPreview(null)} />
        </Card>
      )}

      {mode === 'claude' && (
        <Card>
          <T weight="600">アプリの履歴のスクショから読み取る</T>
          <T size={13} color={t.sub} style={{ marginTop: 8, lineHeight: 20 }}>
            楽天ペイ・PayPayアプリの「履歴」画面のスクショを選ぶだけで、AIが支払いを読み取って集計します。メールや通知で記録できなかった分の追加に便利です。
          </T>
          <Button title="スクショから読み取る" onPress={() => router.push('/screenshot-import' as never)} />
        </Card>
      )}

      {(mode === 'claude' || mode === 'cloud') && (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <ServiceBadge service="paypay" />
            <T weight="600" style={{ flex: 1 }}>iPhone：支払いのたびに自動で記録（iOS 27以上）</T>
          </View>
          <T size={13} color={t.sub} style={{ marginTop: 10, lineHeight: 20 }}>
            PayPayの「利用速報」通知が届くたびに、iPhoneのショートカットが通知の内容を自分のGmailへ送り、PAYLOG AI が自動で仮登録します。月1回CSVを取り込むと、正式なデータに置き換わります。
          </T>
          <Button kind="ghost" title={showGuide ? '設定方法を閉じる' : '設定方法を見る（5分）'} onPress={() => setShowGuide(!showGuide)} />
          {showGuide && (
            <View style={{ marginTop: 6 }}>
              {([
                { text: 'PayPayアプリ →［アカウント］→［通知設定］で「利用速報」（重要なお知らせ）をオンにします。', label: 'PayPayを開く', app: 'paypay' as AppKey, run: () => tryOpen('paypay') },
                { text: 'iPhoneの「メール」アプリに、PAYLOG AI とつないだGmailを追加しておきます（ショートカットがメールを送るため）。設定アプリ →［アプリ］→［メール］→［メールアカウント］から追加できます。' },
                { text: '「ショートカット」アプリ →［オートメーション］→［＋］→「通知」を選び、App で「PayPay」を選びます。「メッセージ」に「円」を含む、の条件を付けると広告の通知を減らせます。', label: 'ショートカットを開く', app: 'shortcuts' as AppKey, run: () => tryOpen('shortcuts') },
                { text: 'アクションに「メールを送信」を追加。宛先は自分のGmail、件名は右のボタンでコピーした文字を貼り付けます。本文は「タイトル: 」のあとに通知の［タイトル］、改行して「本文: 」のあとに通知の［本文］を入れます。「作成シートを表示」はオフにします。', label: copied ? 'コピーしました ✓' : '件名をコピー', run: () => Clipboard.setStringAsync(RELAY_SUBJECT).then(() => setCopied(true)).catch(() => {}) },
                { text: '「すぐに実行」を選び、「実行時に通知」もオフにして保存します。これで、PayPayで払うたびに自動で送られます。' },
                mode === 'cloud'
                  ? { text: 'Gmailからの自動取り込み（Googleの自動スクリプト）を設定しておくと、10分ごとにPayPayの分も取り込まれます。', label: '自動取り込みを設定する', run: () => router.push('/gmail-script') }
                  : gmailOn
                  ? { text: 'Gmailからの自動取り込みはオンになっています ✓ PAYLOG AI を開くたびにPayPayの分も取り込みます。' }
                  : { text: 'Gmailからの自動取り込みをオンにします（最初の1回だけ）。', label: gmailBusy ? '取り込み中…' : '取り込みを始める', run: () => syncGmail(90).then(refreshGmailState) },
              ] as { text: string; label?: string; app?: AppKey; run?: () => void }[]).map((step, i) => (
                <View key={i} style={{ marginTop: 12 }}>
                  <View style={{ flexDirection: 'row' }}>
                    <T weight="700" color={t.gold} style={{ width: 22 }}>{i + 1}</T>
                    <T size={13} style={{ flex: 1, lineHeight: 20 }}>{step.text}</T>
                  </View>
                  {step.label && step.app && Platform.OS === 'web' ? (
                    // claude.ai の中では window.open が止められるため、本物のリンク（<a href>）にする
                    <Text
                      accessibilityRole="link"
                      // @ts-expect-error react-native-web のみ
                      href={APPS[step.app].store}
                      hrefAttrs={{ target: '_blank', rel: 'noopener' }}
                      style={{ marginLeft: 22, marginTop: 10, paddingVertical: 13, borderRadius: 14, borderWidth: 1, borderColor: t.line, textAlign: 'center', fontWeight: '600', fontSize: 15, color: t.text, textDecorationLine: 'none' }}
                    >
                      {step.label}
                    </Text>
                  ) : step.label && step.run && (
                    <View style={{ marginLeft: 22 }}>
                      <Button kind="ghost" title={step.label} onPress={step.run} />
                    </View>
                  )}
                </View>
              ))}
              {!!openNote && <T size={12} color={t.sub} style={{ marginTop: 8 }}>{openNote}</T>}
              {Platform.OS === 'web' && (
                <T size={11} color={t.faint} style={{ marginTop: 8, lineHeight: 16 }}>
                  ※「〇〇を開く」を押すと App Store のページが出ます。右上の［開く］を押すとアプリが起動します。
                </T>
              )}
              <View style={{ marginTop: 12, padding: 12, borderRadius: 10, backgroundColor: t.surface }}>
                <T size={12} color={t.sub}>件名（この文字ちょうど）</T>
                <T weight="700" style={{ marginTop: 4 }} selectable>{RELAY_SUBJECT}</T>
              </View>
              <T size={11} color={t.faint} style={{ marginTop: 8, lineHeight: 16 }}>
                ※ iOS 27 の「通知」オートメーションを使います。画面の言葉はiOSのバージョンで少し違うことがあります。{'\n'}
                ※ 安全のため、自分から自分へ送ったメールだけを受け付けます。
              </T>
            </View>
          )}
        </Card>
      )}

      {(mode === 'claude' || mode === 'cloud') && (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <ServiceBadge service="rakuten" />
            <T weight="600" style={{ flex: 1 }}>iPhone：楽天ペイも支払いのたびに記録（iOS 27以上）</T>
          </View>
          <T size={13} color={t.sub} style={{ marginTop: 10, lineHeight: 20 }}>
            楽天ペイのメールが届かないときも、楽天ペイアプリの通知から記録できます。PayPayと同じ作り方で、オートメーションをもう1つ作ります。
          </T>
          <Button kind="ghost" title={showRakutenGuide ? '設定方法を閉じる' : '設定方法を見る（3分）'} onPress={() => setShowRakutenGuide(!showRakutenGuide)} />
          {showRakutenGuide && (
            <View style={{ marginTop: 6 }}>
              {[
                '楽天ペイアプリの通知をオンにします（iPhoneの設定 → 通知 → 楽天ペイ）。',
                '「ショートカット」→［オートメーション］→［＋］→「通知」→ App で「楽天ペイ」を選びます。フィルタは付けなくてOKです（支払い以外の通知は、PAYLOG AIが自動で無視します）。',
                'アクション「メールを送信」を追加。宛先・送信元は自分のGmail、件名は下のボタンでコピーした文字、本文は通知の［本文］。「作成シートを表示」はオフ。',
                '「実行前に確認」をオフにして保存します。',
              ].map((step, i) => (
                <View key={i} style={{ flexDirection: 'row', marginTop: 10 }}>
                  <T weight="700" color={t.gold} style={{ width: 22 }}>{i + 1}</T>
                  <T size={13} style={{ flex: 1, lineHeight: 20 }}>{step}</T>
                </View>
              ))}
              <View style={{ marginTop: 12, padding: 12, borderRadius: 10, backgroundColor: t.surface }}>
                <T size={12} color={t.sub}>件名（この文字ちょうど）</T>
                <T weight="700" style={{ marginTop: 4 }} selectable>{RELAY_SUBJECT_RAKUTEN}</T>
              </View>
              <Button
                kind="ghost"
                title={copiedRakuten ? 'コピーしました ✓' : '件名をコピー'}
                onPress={() => Clipboard.setStringAsync(RELAY_SUBJECT_RAKUTEN).then(() => setCopiedRakuten(true)).catch(() => {})}
              />
              <T size={11} color={t.faint} style={{ marginTop: 6, lineHeight: 16 }}>
                ※ 通知からの記録は「仮登録」です。あとで楽天ペイのメールが届いた支払いは、同じ支払いとして1件にまとめます。
              </T>
            </View>
          )}
        </Card>
      )}

      {notificationsSupported && (
        <>
          <SectionTitle>ANDROID：支払い通知から自動登録</SectionTitle>
          <Card>
            {granted ? (
              <>
                <T weight="600">オンになっています ✓</T>
                <T size={13} color={t.sub} style={{ marginTop: 8, lineHeight: 20 }}>
                  PayPay・楽天ペイで支払うと、アプリを開いたときに「仮登録」されます。あとでCSVやメールが届くと、自動で「確定」に置き換わります。
                </T>
              </>
            ) : (
              <>
                <T weight="600">支払い通知の読み取りについて</T>
                <T size={13} color={t.sub} style={{ marginTop: 8, lineHeight: 20 }}>
                  この機能をオンにすると、PAYLOG AI は端末の「通知へのアクセス」を使って、PayPayアプリと楽天ペイアプリの通知のうち、金額が書かれた支払いの通知だけを読み取ります。{'\n'}
                  ・読み取った内容（金額・店名・時刻）は家計簿の登録だけに使います{'\n'}
                  ・ほかのアプリの通知は読みません・保存しません{'\n'}
                  ・いつでも端末の設定からオフにできます
                </T>
                <Button title="同意して設定を開く" onPress={openNotificationSettings} />
              </>
            )}
          </Card>
        </>
      )}

      {!isCloudEnabled && txs.length === 0 && (
        <Card>
          <T weight="600">まずは試してみる</T>
          <T size={13} color={t.sub} style={{ marginTop: 6, lineHeight: 20 }}>
            架空のサンプルデータ（約2か月分）を入れて、画面の動きを確認できます。設定の「全データを削除」でいつでも消せます。
          </T>
          <Button
            kind="ghost"
            title="サンプルデータで試す"
            onPress={async () => {
              const pv = await previewImport(store, makeSampleDrafts(), txs);
              const n = await commitImport(store, pv);
              await reload();
              setMsg(`サンプルデータを${n}件入れました。ホーム・分析を見てみてください。`);
            }}
          />
        </Card>
      )}

      {txs.some((x) => x.memo === 'サンプル') && (
        <Card>
          <T size={13} color={t.sub}>サンプルデータが入っています。本物のデータを入れる前に消しておくと集計が正確になります。</T>
          <Button
            kind="danger"
            title="サンプルデータだけ消す"
            onPress={async () => {
              if (!(await confirm('サンプルデータを消す', 'メモが「サンプル」の取引だけを消します。本物のデータは消えません。', '消す'))) return;
              const ids = txs.filter((y) => y.memo === 'サンプル').map((y) => y.id);
              if (store.removeMany) await store.removeMany(ids);
              else for (const id of ids) await store.remove(id);
              await reload();
              setMsg('サンプルデータを消しました。');
            }}
          />
        </Card>
      )}

      <SectionTitle>楽天ペイ</SectionTitle>
      {mode === 'claude' ? (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <ServiceBadge service="rakuten" />
            <T weight="600">Gmailから自動で取り込む</T>
          </View>
          {gmailOn ? (
            <>
              <T size={13} color={t.sub} style={{ marginTop: 10, lineHeight: 20 }}>
                オンになっています ✓ PAYLOG AI を開くたびに、新しい楽天ペイのメール（支払い・取消）を自動で取り込みます。
                {lastSync ? `\n最後に確認：${new Date(lastSync).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}` : ''}
              </T>
              {!!gmailNote && <T size={13} style={{ marginTop: 8 }}>{gmailNote}</T>}
              <Button kind="ghost" title={gmailBusy ? '確認中…' : '今すぐ確認する'} disabled={gmailBusy} onPress={() => syncGmail().then(refreshGmailState)} />
            </>
          ) : (
            <>
              <T size={13} color={t.sub} style={{ marginTop: 10, lineHeight: 20 }}>
                claude.ai につないだGmailから、楽天ペイの「ご利用内容確認」「お支払い完了」「取消」のメールだけを読み取って登録します。{'\n'}
                ・最初は過去3か月分を取り込みます{'\n'}
                ・以後は、開くたびに新しいメールだけを確認します{'\n'}
                ・メール本文は保存しません。同じメールを二重に登録しません
              </T>
              {!!gmailNote && <T size={13} style={{ marginTop: 8 }}>{gmailNote}</T>}
              <Button
                title={gmailBusy ? '取り込み中…' : 'Gmailから取り込みを始める'}
                disabled={gmailBusy}
                onPress={() => syncGmail(90).then(refreshGmailState)}
              />
              <T size={11} color={t.faint} style={{ marginTop: 8 }}>初回だけ「Gmailの利用を許可しますか」と聞かれます。「許可」を押してください。</T>
            </>
          )}
        </Card>
      ) : (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <ServiceBadge service="rakuten" />
            <T weight="600">Gmailから自動で取り込む</T>
          </View>
          <T size={13} color={t.sub} style={{ marginTop: 10, lineHeight: 20 }}>
            Googleの無料の自動スクリプトを1回入れると、楽天ペイのメールとiPhoneからのPayPay通知メールを、10分ごとに自動で登録します（アプリを開かなくても記録されます）。
          </T>
          {isCloudEnabled ? (
            <>
              <Button title="設定する（5分）" onPress={() => router.push('/gmail-script')} />
              <T size={12} weight="600" color={t.sub} style={{ marginTop: 10 }} onPress={() => router.push('/rakuten-setup')}>
                メール転送で設定する（上級者向け） ›
              </T>
            </>
          ) : (
            <T size={12} color={t.faint} style={{ marginTop: 10 }}>※ claude.ai 上で開くか、アカウント版で使えます。</T>
          )}
        </Card>
      )}
    </Screen>
  );
}

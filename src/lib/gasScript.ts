// Googleの自動スクリプト（Apps Script）の本文を作る。合言葉（トークン）を埋め込んだものをコピーして使う。
// 動き：10分ごとに自分のGmailから「楽天ペイのメール」「PAYLOG PayPay通知」を探し、PAYLOG AI に送る。
// ・送ったメールのIDを覚えて、同じメールは2回送らない（サーバー側でも二重登録を防止）
// ・メールの中身はPAYLOG AIのサーバーに送るだけで、Google側には何も保存しない

export const INGEST_URL_PATH = '/functions/v1/gmail-ingest';

export function buildGasScript(token: string, supabaseUrl: string): string {
  const url = supabaseUrl.replace(/\/$/, '') + INGEST_URL_PATH;
  return `// PAYLOG AI 自動取り込み（このスクリプトは、あなたのGoogleアカウントの中だけで動きます）
// 使い方：上のメニューで「start」を選んで［実行］→ Googleの許可画面で許可。以後10分ごとに自動で動きます。
// 止めたいとき：「stop」を選んで［実行］。
const PAYLOG_TOKEN = '${token}'; // 他の人に見せないでください（漏れたらアプリで再発行）
const PAYLOG_URL = '${url}';
// 探すメールの条件は PAYLOG AI のサーバーから受け取る（つながらないときは下の条件）
const QUERY = '(from:no-reply@pay.rakuten.co.jp OR from:order@mail.checkout.rakuten.co.jp OR subject:"PAYLOG PayPay通知" OR subject:"PAYLOG 楽天ペイ通知")';

function getQuery() {
  try {
    var r = UrlFetchApp.fetch(PAYLOG_URL, { method: 'get', muteHttpExceptions: true });
    if (r.getResponseCode() === 200) {
      var q = JSON.parse(r.getContentText()).query;
      if (q) return q;
    }
  } catch (e) {}
  return QUERY;
}

function start() {
  stop();
  ScriptApp.newTrigger('sync').timeBased().everyMinutes(10).create();
  sync(true);
}

function stop() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
}

function sync(first) {
  var props = PropertiesService.getUserProperties();
  var sent = JSON.parse(props.getProperty('sent') || '[]');
  var seen = {};
  sent.forEach(function (id) { seen[id] = true; });
  var threads = GmailApp.search(getQuery() + (first === true ? ' newer_than:90d' : ' newer_than:3d'), 0, first === true ? 200 : 50);
  var mails = [];
  threads.forEach(function (th) {
    th.getMessages().forEach(function (m) {
      if (seen[m.getId()]) return;
      var auth = m.getHeader('Authentication-Results') || '';
      mails.push({
        id: m.getId(),
        subject: m.getSubject(),
        from: m.getFrom(),
        to: m.getTo().split(','),
        date: m.getDate().toISOString(),
        body: m.getPlainBody().slice(0, 20000),
        dkim: /dkim=pass[^;]*rakuten\\.co\\.jp/i.test(auth) ? 'pass' : (auth ? 'fail' : 'none'),
      });
    });
  });
  for (var i = 0; i < mails.length; i += 50) {
    var chunk = mails.slice(i, i + 50);
    var res = UrlFetchApp.fetch(PAYLOG_URL, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-paylog-token': PAYLOG_TOKEN },
      payload: JSON.stringify({ mails: chunk }),
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) {
      Logger.log('PAYLOG AI に送れませんでした（' + res.getResponseCode() + '）' + res.getContentText());
      break;
    }
    Logger.log('送信しました：' + res.getContentText());
    chunk.forEach(function (m) { sent.push(m.id); });
  }
  props.setProperty('sent', JSON.stringify(sent.slice(-400)));
}
`;
}

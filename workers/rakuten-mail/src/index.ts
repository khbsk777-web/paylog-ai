// 楽天ペイ「ご利用内容確認メール」を受け取って取引を登録する Cloudflare Email Worker
//
// 流れ：Gmailの転送 → r-xxxx@<受信ドメイン> → このWorker → Supabaseに登録
// 守ること：
//  - メール本文はどこにも保存しない（読み取ったら破棄）
//  - 楽天の電子署名(DKIM)が確認できないメールは登録しない
//  - Supabaseの管理キーは Cloudflare の Secret に置く（コードに書かない）

import PostalMime from 'postal-mime';
import { isTrustedRakutenSender, parseRakutenMail, RAKUTEN_SENDER_DOMAINS } from '../../../src/lib/core/rakutenMail';
import { makeDedupeKey, normalizeMerchant } from '../../../src/lib/core/dedupe';
import { categorizeByRules } from '../../../src/lib/core/categories';

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string; // Secret
}

interface ForwardableEmailMessage {
  from: string;
  to: string;
  headers: Headers;
  raw: ReadableStream<Uint8Array>;
  rawSize: number;
  setReject(reason: string): void;
}

const MAX_SIZE = 512 * 1024;

async function rest(env: Env, path: string, init: RequestInit = {}) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
  // 登録・更新は本文が空で返ってくることがあるので、空なら null
  const body = await res.text();
  return body ? JSON.parse(body) : null;
}

/** Authentication-Results / ARC-Authentication-Results に楽天ドメインの dkim=pass があるか */
export function hasRakutenDkimPass(headers: Headers): boolean {
  const all = [headers.get('authentication-results'), headers.get('arc-authentication-results')].filter(Boolean).join(';');
  const re = /dkim=pass[^;]*header\.(?:d|i)=@?([a-z0-9.\-]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(all))) {
    const d = m[1].toLowerCase();
    if (RAKUTEN_SENDER_DOMAINS.some((x) => d === x || d.endsWith('.' + x))) return true;
  }
  return false;
}

export default {
  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    if (message.rawSize > MAX_SIZE) return message.setReject('Message too large');

    const local = message.to.split('@')[0].toLowerCase();
    if (!/^r-[0-9a-f]{18}$/.test(local)) return message.setReject('Unknown address');

    const rows = (await rest(env, `inbound_addresses?local_part=eq.${local}&active=eq.true&select=user_id`)) as { user_id: string }[];
    if (rows.length === 0) return message.setReject('Unknown address');
    const userId = rows[0].user_id;

    const raw = await new Response(message.raw).arrayBuffer();
    const mail = await PostalMime.parse(raw);
    const subject = (mail.subject ?? '').slice(0, 200);
    const fromAddr = mail.from?.address ?? message.from;

    // 1) Gmailの「転送の確認」メール → 確認コードをアプリに表示するため保存
    if (/forwarding-noreply@google\.com$/i.test(fromAddr)) {
      const code = (mail.text ?? '').match(/(?:確認コード|Confirmation code)[^0-9]*(\d{6,12})/i)?.[1] ?? subject.match(/#(\d{6,12})/)?.[1];
      if (code) {
        await rest(env, `inbound_addresses?user_id=eq.${userId}`, {
          method: 'PATCH',
          body: JSON.stringify({ forwarding_code: code }),
        });
      }
      return;
    }

    // 2) 楽天からのメールか確認（送信元＋電子署名）
    const queue = (reason: string) =>
      rest(env, 'review_queue', { method: 'POST', body: JSON.stringify({ user_id: userId, subject, reason }) });

    if (!isTrustedRakutenSender(fromAddr)) return void (await queue('楽天以外からのメールのため登録しませんでした'));
    if (!hasRakutenDkimPass(message.headers)) return void (await queue('楽天の電子署名が確認できないため登録しませんでした'));

    // 3) 読み取り
    const { draft, reason } = parseRakutenMail(subject, mail.text || mail.html || '');
    if (!draft) return void (await queue(reason ?? '読み取れませんでした'));

    const rules = (await rest(env, `merchant_rules?user_id=eq.${userId}&select=merchant_key,category_id`)) as {
      merchant_key: string;
      category_id: string;
    }[];
    const categoryId =
      categorizeByRules(
        draft.merchant,
        rules.map((r) => ({ merchantKey: r.merchant_key, categoryId: r.category_id })),
        normalizeMerchant,
      ) ?? 'other';

    // 4) 登録（同じキーがあれば何もしない＝二重登録防止）
    await rest(env, 'transactions?on_conflict=user_id,dedupe_key', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({
        user_id: userId,
        service: 'rakuten',
        occurred_at: draft.occurredAt,
        merchant: draft.merchant,
        amount: draft.amount,
        direction: draft.direction,
        status: 'confirmed',
        category_id: categoryId,
        source: 'email',
        external_id: draft.externalId ?? null,
        dedupe_key: makeDedupeKey(draft),
        needs_review: !!draft.needsReview || categoryId === 'other',
      }),
    });
  },
};

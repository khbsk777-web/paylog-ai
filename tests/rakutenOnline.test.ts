import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isRakutenOnlineMail, parseRakutenOnlineMail } from '../src/lib/core/rakutenMail';

const html = readFileSync(new URL('./fixtures/rakuten-online.html', import.meta.url), 'utf8');

describe('楽天ペイ（オンライン決済）注文受付メール', () => {
  it('お店・日時・金額・注文番号を読む', () => {
    const { draft } = parseRakutenOnlineMail('楽天ペイ 注文受付（自動配信メール）', html);
    expect(draft).toMatchObject({
      service: 'rakuten', merchant: 'hottomotto', amount: 470, direction: 'payment',
      occurredAt: '2026-12-05T11:54:57+09:00', externalId: 'online:ch_6GY16XR0XCK', needsReview: false,
    });
  });
  it('対象メールの判定（お申込完了・ニュースは対象外）', () => {
    expect(isRakutenOnlineMail('楽天ペイ 注文受付（自動配信メール）', 'order@mail.checkout.rakuten.co.jp')).toBe(true);
    expect(isRakutenOnlineMail('楽天ペイ お申込完了（自動配信メール）', 'order@mail.checkout.rakuten.co.jp')).toBe(false);
    expect(isRakutenOnlineMail('楽天ペイ 注文受付（自動配信メール）', 'evil@example.com')).toBe(false);
  });
});

describe('Gmailの文字だけの本文（Googleスクリプトの getPlainBody）でも読める', () => {
  it('ラベルの次の行の値を読む', () => {
    const plain = [
      '楽天ペイ（オンライン決済）ご利用内容確認メール', 'テスト 太郎 様',
      'この度は提携サイト「ｈｏｔｔｏｍｏｔｔｏ」にて楽天ペイ（オンライン決済）をご利用いただきまして、誠にありがとうございます。',
      'ご注文内容', 'ご注文番号：', 'ch_6GY16XR0XCK', 'ご注文日：', '2026-12-05 11:54:57',
      'ご注文金額：', '470円', 'ポイント/楽天ペイ残高利用：', '-0円', 'お支払い金額：', '470円',
      'ご利用サイト：', 'ｈｏｔｔｏｍｏｔｔｏ',
    ].join('\n');
    expect(parseRakutenOnlineMail('楽天ペイ 注文受付（自動配信メール）', plain).draft).toMatchObject({ merchant: 'hottomotto', amount: 470, externalId: 'online:ch_6GY16XR0XCK' });
  });
});

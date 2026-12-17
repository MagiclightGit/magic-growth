import { describe, expect, it } from 'vitest';
import { replyIntent } from './outreach-intent.js';

describe('reply intent', () => {
  it('detects full-body stop requests and preserves refusal as non-opt-out', () => {
    expect(
      replyIntent(
        'Hello,\n\nWe have never consented to receive marketing emails from you. Stop sending us commercial messages immediately, remove this address from your prospecting lists.',
      ),
    ).toMatchObject({ unsubscribe: true, removal: true });
    expect(replyIntent('Thanks, but we are not interested.')).toMatchObject({
      unsubscribe: false,
    });
  });
  it('ignores quoted original mail', () => {
    expect(
      replyIntent('Hello,\n\nOriginal Message\nPlease stop emailing me.'),
    ).toMatchObject({ unsubscribe: false });
    expect(replyIntent('你好，\n\n> 请停止发送邮件')).toMatchObject({
      unsubscribe: false,
    });
  });
});

it.each([
  'unsubscribe',
  'STOP!',
  '取消订阅',
  '请不要再联系我',
  'Hi,\nPlease remove me from your mailing list.',
  'Never contact me again.',
  'Hello,\nPlease stop emailing me.',
  'Thanks. Do not send me any more emails.',
  'Please unsubscribe me',
  'x'.repeat(4100) + '\n\nPlease stop sending me emails.',
])('suppresses clear opt-outs %#', (text) => {
  expect(replyIntent(text).unsubscribe).toBe(true);
});
it.each([
  'Thanks, I am interested.\nOn Tuesday, someone wrote:\nPlease unsubscribe me',
  'Do not stop contacting us.',
  'Not this time.',
  'To unsubscribe, click here',
  'Please stop sending the wrong invoice.',
  'We will file a complaint about pricing.',
])('does not suppress an unrelated reply %#', (text) => {
  expect(replyIntent(text).unsubscribe).toBe(false);
});
it('flags a complaint separately from removal', () => {
  expect(
    replyIntent('Please delete my personal data. I will file a complaint.'),
  ).toEqual({ unsubscribe: true, complaint: true, removal: true });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatReplySubject } from '@guangmo/contracts';
import {
  ResendOutreach,
  buildThreadHeaders,
  normalizeRfcMessageId,
  replyMessageId,
  resolveThreading,
} from './resend.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('email threading helpers', () => {
  it('normalizes RFC Message-ID headers with or without angle brackets', () => {
    expect(normalizeRfcMessageId('<abc@mail.gmail.com>')).toBe(
      '<abc@mail.gmail.com>',
    );
    expect(normalizeRfcMessageId('abc@mail.gmail.com')).toBe(
      '<abc@mail.gmail.com>',
    );
    expect(normalizeRfcMessageId('  <xyz@resend.dev>  ')).toBe(
      '<xyz@resend.dev>',
    );
    expect(normalizeRfcMessageId('not-an-id')).toBeNull();
  });

  it('extracts inbound Message-ID from case-insensitive headers or fallback', () => {
    expect(
      replyMessageId(
        { 'Message-Id': '<reply-1@mail.gmail.com>' },
        '<fallback@mail.gmail.com>',
      ),
    ).toBe('<reply-1@mail.gmail.com>');
    expect(replyMessageId({}, 'reply-2@mail.gmail.com')).toBe(
      '<reply-2@mail.gmail.com>',
    );
  });

  it('builds deduplicated References chains and sets In-Reply-To to latest reply', () => {
    expect(
      buildThreadHeaders(
        [
          '<root@resend.dev>',
          '<reply-1@mail.gmail.com>',
          '<root@resend.dev>',
          null,
        ],
        '<reply-1@mail.gmail.com>',
      ),
    ).toEqual({
      inReplyTo: '<reply-1@mail.gmail.com>',
      references: '<root@resend.dev> <reply-1@mail.gmail.com>',
    });

    expect(
      buildThreadHeaders(['<root@resend.dev>'], '<reply-2@mail.gmail.com>'),
    ).toEqual({
      inReplyTo: '<reply-2@mail.gmail.com>',
      references: '<root@resend.dev> <reply-2@mail.gmail.com>',
    });
  });

  it('keeps backward compatibility when resolveThreading receives a single string', () => {
    expect(resolveThreading('<root@resend.dev>')).toEqual({
      inReplyTo: '<root@resend.dev>',
      references: '<root@resend.dev>',
    });
  });

  it('sends separate In-Reply-To and References headers through Resend', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ id: 'resend-msg-1' }));
    vi.stubGlobal('fetch', fetchMock);

    const client = new ResendOutreach('re_test_key');
    await expect(
      client.send(
        {
          id: 'job-1',
          mailbox: 'cooperation@magictattoo.ai',
          recipient: 'contact.airace@gmail.com',
          subject: 'Re: Partnership with MagicTattoo',
          body: 'Thanks for replying!',
        },
        {
          inReplyTo: '<airace-reply@mail.gmail.com>',
          references: '<root@magictattoo.ai> <airace-reply@mail.gmail.com>',
        },
      ),
    ).resolves.toEqual({ id: 'resend-msg-1' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      from: string;
      to: string[];
      reply_to: string;
      subject: string;
      headers: Record<string, string>;
    };
    expect(body.from).toBe('cooperation@magictattoo.ai');
    expect(body.to).toEqual(['contact.airace@gmail.com']);
    expect(body.reply_to).toBe('cooperation@magictattoo.ai');
    expect(body.headers).toEqual({
      'In-Reply-To': '<airace-reply@mail.gmail.com>',
      References: '<root@magictattoo.ai> <airace-reply@mail.gmail.com>',
    });
  });

  it('normalizes reply subjects without duplicating Re:', () => {
    expect(formatReplySubject('MagicTattoo Collaboration')).toBe(
      'Re: MagicTattoo Collaboration',
    );
    expect(formatReplySubject('Re: MagicTattoo Collaboration')).toBe(
      'Re: MagicTattoo Collaboration',
    );
    expect(formatReplySubject('RE: re:   MagicTattoo Collaboration ')).toBe(
      'Re: MagicTattoo Collaboration',
    );
  });
});

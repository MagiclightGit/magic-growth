import { z } from 'zod';
import { setTimeout as delay } from 'node:timers/promises';

const receivedMail = z.object({
  id: z.string().min(1),
  from: z.string(),
  to: z.array(z.string()),
  created_at: z.coerce.date(),
});

export class ResendError extends Error {
  constructor(readonly status: number) {
    super(`Resend 请求失败（HTTP ${status}）`);
  }
}

export class ResendOutreach {
  private nextRequestAt = 0;

  constructor(private readonly apiKey: string) {}

  private async request<T>(
    path: string,
    schema: z.ZodType<T>,
    send?: { key: string; body: object },
  ) {
    const wait = this.nextRequestAt - Date.now();
    if (wait > 0) await delay(wait);
    this.nextRequestAt = Date.now() + 550;
    const response = await fetch('https://api.resend.com' + path, {
      method: send ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        ...(send && {
          'Content-Type': 'application/json',
          'Idempotency-Key': send.key,
        }),
      },
      body: send ? JSON.stringify(send.body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new ResendError(response.status);
    return schema.parse(await response.json());
  }

  async verifyDomains(addresses: string[]) {
    const required = new Set(addresses.map((address) => address.split('@')[1]));
    const domain = z.object({
      id: z.string(),
      name: z.string(),
      status: z.string(),
      capabilities: z.object({ sending: z.string(), receiving: z.string() }),
    });
    let after = '';
    do {
      const page = await this.request(
        '/domains?' +
          new URLSearchParams({ limit: '100', ...(after && { after }) }),
        z.object({ data: z.array(domain), has_more: z.boolean() }),
      );
      for (const item of page.data) {
        if (
          item.status === 'verified' &&
          item.capabilities.sending === 'enabled' &&
          item.capabilities.receiving === 'enabled'
        )
          required.delete(item.name.toLowerCase());
      }
      if (!required.size || !page.has_more) break;
      const next = page.data.at(-1)?.id;
      if (!next || next === after) throw new Error('Resend 域名分页异常');
      after = next;
    } while (after);
    return required.size === 0;
  }

  listReceived(addresses: string[], start: Date, end: Date, after?: string) {
    const query = new URLSearchParams({
      to: addresses.join(','),
      start_date: start.toISOString(),
      end_date: end.toISOString(),
      limit: '100',
      ...(after && { after }),
    });
    return this.request(
      '/emails/receiving?' + query,
      z.object({ data: z.array(receivedMail), has_more: z.boolean() }),
    );
  }

  readReceived(id: string) {
    return this.request(
      `/emails/receiving/${encodeURIComponent(id)}?html_format=cid`,
      receivedMail.extend({
        subject: z.string().nullish(),
        text: z.string().nullable(),
        html: z.string().nullish(),
        headers: z.record(z.string(), z.string()),
      }),
    );
  }

  async messageId(id: string) {
    const mail = await this.request(
      `/emails/${encodeURIComponent(id)}`,
      z.object({ message_id: z.string().nullish() }),
    );
    return /^<[^<>\s]+@[^<>\s]+>$/.test(mail.message_id ?? '')
      ? (mail.message_id ?? null)
      : null;
  }

  send(
    mail: {
      id: string;
      mailbox: string;
      recipient: string;
      subject: string;
      body: string;
      htmlBody?: string | null;
    },
    parentMessageId?: string,
  ) {
    return this.request('/emails', z.object({ id: z.string().min(1) }), {
      key: `creator-outreach/${mail.id}`,
      body: {
        from: mail.mailbox,
        to: [mail.recipient],
        reply_to: mail.mailbox,
        subject: mail.subject,
        text: mail.body,
        ...(mail.htmlBody && { html: mail.htmlBody }),
        ...(parentMessageId && {
          headers: {
            'In-Reply-To': parentMessageId,
            References: parentMessageId,
          },
        }),
      },
    });
  }
}

export function replyAddress(from: string) {
  return (from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim().toLowerCase();
}

export function isUnsubscribe(text: string) {
  const firstLine = text.trim().split(/\r?\n/, 1)[0] ?? '';
  return /^(?:unsubscribe|stop|退订|取消订阅|please unsubscribe me|please stop (?:emailing|contacting) me)[.!。！]?$/iu.test(
    firstLine.trim(),
  );
}

export function replyReferences(headers: Record<string, string>) {
  return new Set(
    Object.entries(headers).flatMap(([name, value]) =>
      ['in-reply-to', 'references'].includes(name.toLowerCase())
        ? (value.match(/<[^<>\s]+@[^<>\s]+>/g) ?? [])
        : [],
    ),
  );
}

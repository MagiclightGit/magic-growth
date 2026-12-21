import { z } from 'zod';
import { mailFileLimit } from '@guangmo/contracts';
import { incomingFiles, type OutgoingFiles } from './mail-files.js';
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
        attachments: z.array(z.unknown()).nullish(),
        subject: z.string().nullish(),
        message_id: z.string().nullish(),
        text: z.string().nullable(),
        html: z.string().nullish(),
        headers: z.record(z.string(), z.string()),
      }),
    );
  }

  async files(id: string) {
    const page = await this.request(
      `/emails/receiving/${encodeURIComponent(id)}/attachments`,
      z.object({
        data: z.array(
          z.object({
            filename: z.string().nullish(),
            size: z.number().int().nonnegative(),
            download_url: z.string(),
          }),
        ),
      }),
    );
    let left = mailFileLimit;
    const files = [];
    const deadline = Date.now() + 15000;
    for (const file of page.data.slice(0, 20)) {
      let content: Buffer | null = null;
      if (
        file.size > 0 &&
        file.size <= left &&
        Date.now() < deadline &&
        file.download_url.startsWith('https://')
      ) {
        try {
          const response = await fetch(file.download_url, {
            redirect: 'error',
            signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
          });
          if (response.ok && response.body) {
            const reader = response.body.getReader();
            const chunks: Uint8Array[] = [];
            let size = 0;
            while (true) {
              const chunk = await reader.read();
              if (chunk.done) break;
              size += chunk.value.length;
              if (size > file.size) {
                await reader.cancel();
                break;
              }
              chunks.push(chunk.value);
            }
            if (size === file.size) {
              content = Buffer.concat(chunks);
              left -= size;
            }
          }
        } catch {
          content = null;
        }
      }
      files.push({ filename: file.filename, size: file.size, content });
    }
    return incomingFiles(files);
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
      attachments?: OutgoingFiles;
    },
    threading?: MailThreading,
  ) {
    const resolved = resolveThreading(threading);
    return this.request('/emails', z.object({ id: z.string().min(1) }), {
      key: `creator-outreach/${mail.id}`,
      body: {
        from: mail.mailbox,
        to: [mail.recipient],
        reply_to: mail.mailbox,
        subject: mail.subject,
        text: mail.body,
        ...(mail.attachments?.length ? { attachments: mail.attachments } : {}),
        ...(mail.htmlBody && { html: mail.htmlBody }),
        ...(resolved && {
          headers: {
            'In-Reply-To': resolved.inReplyTo,
            References: resolved.references,
          },
        }),
      },
    });
  }
}

export type MailThreading = string | { inReplyTo: string; references?: string };

export function resolveThreading(
  threading?: MailThreading,
): { inReplyTo: string; references: string } | null {
  if (!threading) return null;
  if (typeof threading === 'string') {
    const id = normalizeRfcMessageId(threading);
    return id ? { inReplyTo: id, references: id } : null;
  }
  const inReplyTo = normalizeRfcMessageId(threading.inReplyTo);
  if (!inReplyTo) return null;
  const references = threading.references?.trim() || inReplyTo;
  return { inReplyTo, references };
}

export function normalizeRfcMessageId(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^<[^<>\s]+@[^<>\s]+>$/.test(trimmed)) return trimmed;
  if (/^[^<>\s]+@[^<>\s]+$/.test(trimmed)) return `<${trimmed}>`;
  const embedded = trimmed.match(/<[^<>\s]+@[^<>\s]+>/)?.[0];
  return embedded ?? null;
}

export function buildThreadHeaders(
  chain: (string | null | undefined)[],
  preferredInReplyTo?: string | null,
): { inReplyTo: string; references: string } | undefined {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const raw of chain) {
    const id = normalizeRfcMessageId(raw);
    if (id && !seen.has(id)) {
      seen.add(id);
      ordered.push(id);
    }
  }
  const inReplyTo = normalizeRfcMessageId(preferredInReplyTo) ?? ordered.at(-1);
  if (!inReplyTo) return undefined;
  if (!seen.has(inReplyTo)) ordered.push(inReplyTo);
  return {
    inReplyTo,
    references: ordered.join(' '),
  };
}

export function replyMessageId(
  headers: Record<string, string>,
  fallback?: string | null,
): string | null {
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() === 'message-id') {
      const normalized = normalizeRfcMessageId(value);
      if (normalized) return normalized;
    }
  }
  return normalizeRfcMessageId(fallback);
}

export function replyAddress(from: string) {
  return (from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim().toLowerCase();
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

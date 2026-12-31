import nodemailer from 'nodemailer';
import { simpleParser } from 'mailparser';
import { incomingFiles, mimeFiles } from './mail-files.js';
import { z } from 'zod';
import {
  GmailTransportError,
  normalizeMessageId,
  type GmailClient,
  type GmailReceivedReply,
  type GmailSentReference,
} from './gmail.js';
import {
  replyAddress,
  resolveThreading,
  type MailThreading,
} from './mail-threading.js';
import { delegatedGmailGrant } from './gmail-delegation.js';
import { replyOriginal } from './reply-original.js';

const root = 'https://gmail.googleapis.com/gmail/v1/users/me';
const metadata = z.object({
  payload: z.object({
    headers: z.array(z.object({ name: z.string(), value: z.string() })),
  }),
});
const header = (message: z.infer<typeof metadata>, name: string) =>
  message.payload.headers.find((entry) => entry.name.toLowerCase() === name)
    ?.value;
const mime = nodemailer.createTransport({
  streamTransport: true,
  buffer: true,
  newline: 'windows',
});

export class GmailApiClient implements GmailClient {
  private accessToken?: string;

  constructor(
    private readonly address: string,
    private readonly displayName: string,
    private readonly credentials:
      { refreshToken: string } | { delegated: true },
  ) {}

  private async grant() {
    if ('delegated' in this.credentials)
      return delegatedGmailGrant(this.address);
    const { GMAIL_OAUTH_CLIENT_ID: id, GMAIL_OAUTH_CLIENT_SECRET: secret } =
      process.env;
    if (!id || !secret)
      throw new GmailTransportError('Worker 尚未配置 Google 授权客户端', true);
    return {
      grant_type: 'refresh_token',
      client_id: id,
      client_secret: secret,
      refresh_token: this.credentials.refreshToken,
    };
  }

  private async token() {
    if (this.accessToken) return this.accessToken;
    const grant = await this.grant();
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams(grant as Record<string, string>),
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    }).catch(() => {
      throw new GmailTransportError('Google 授权服务暂不可用', true);
    });
    if (!response.ok) {
      const temporary = response.status >= 500 || response.status === 429;
      throw new GmailTransportError(
        temporary
          ? 'Google 授权服务暂不可用'
          : 'delegated' in this.credentials
            ? 'Google 拒绝全域委派，请检查 Workspace 客户端、范围及邮箱状态'
            : 'Google 授权已失效，请重新授权此邮箱',
        temporary,
      );
    }
    this.accessToken = z
      .object({ access_token: z.string().min(1) })
      .parse(await response.json()).access_token;
    return this.accessToken;
  }

  private async request<T>(path: string, schema: z.ZodType<T>, raw?: string) {
    const token = await this.token();
    const response = await fetch(root + path, {
      method: raw ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + token,
        ...(raw ? { 'Content-Type': 'application/json' } : {}),
      },
      body: raw ? JSON.stringify({ raw }) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) {
      if (raw && response.status >= 500) throw new Error('Gmail 发送结果未知');
      if (response.status === 429)
        throw new GmailTransportError(
          'Google 发信频率或当日限额受限，稍后将自动重试',
          true,
        );
      throw new GmailTransportError(
        response.status === 401 || response.status === 403
          ? 'Gmail 拒绝访问，请检查 Google 授权和 Workspace 应用策略'
          : 'Gmail API 请求失败（HTTP ' + response.status + '）',
      );
    }
    return schema.parse(await response.json());
  }

  async verify() {
    const profile = await this.request(
      '/profile',
      z.object({ emailAddress: z.email() }),
    );
    if (profile.emailAddress.toLowerCase() !== this.address)
      throw new GmailTransportError('Google 授权邮箱与发件地址不一致');
  }

  async send(
    mail: Parameters<GmailClient['send']>[0],
    threading?: MailThreading,
  ) {
    const resolved = resolveThreading(threading);
    const messageId =
      '<outreach-' + mail.id + '@' + this.address.split('@')[1] + '>';
    const info = await mime.sendMail({
      from: { name: this.displayName, address: this.address },
      replyTo: this.address,
      to: mail.recipient,
      subject: mail.subject,
      text: mail.body,
      headers: mail.unsubscribeUrl
        ? {
            'List-Unsubscribe': `<${mail.unsubscribeUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          }
        : undefined,
      attachments: mimeFiles(mail.attachments),
      html: mail.htmlBody ?? undefined,
      messageId,
      inReplyTo: resolved?.inReplyTo,
      references: resolved?.references,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    if (!Buffer.isBuffer(info.message))
      throw new GmailTransportError('无法生成 Gmail 邮件内容');
    const sent = await this.request(
      '/messages/send',
      z.object({ id: z.string().min(1) }),
      info.message.toString('base64url'),
    );
    const saved = await this.request(
      '/messages/' +
        encodeURIComponent(sent.id) +
        '?format=metadata&metadataHeaders=Message-ID',
      metadata,
    ).catch(() => undefined);
    return {
      gmailId: sent.id,
      messageId:
        (saved && normalizeMessageId(header(saved, 'message-id'))) || messageId,
    };
  }

  async sentReferences(
    reply: GmailReceivedReply,
  ): Promise<GmailSentReference[]> {
    if (!reply.threadId) return [];
    const thread = await this.request(
      '/threads/' +
        encodeURIComponent(reply.threadId) +
        '?format=metadata&metadataHeaders=Message-ID&metadataHeaders=To&metadataHeaders=Subject',
      z.object({
        messages: z.array(
          metadata.extend({
            id: z.string(),
            labelIds: z.array(z.string()).default([]),
            internalDate: z.coerce.number().int().nonnegative(),
          }),
        ),
      }),
    );
    return thread.messages.flatMap((message) => {
      if (!message.labelIds.includes('SENT')) return [];
      const messageId = normalizeMessageId(header(message, 'message-id'));
      const recipient = replyAddress(header(message, 'to') ?? '');
      const subject = header(message, 'subject');
      if (
        !messageId ||
        !reply.references.has(messageId) ||
        !z.email().safeParse(recipient).success ||
        subject === undefined
      )
        return [];
      return [
        {
          gmailId: message.id,
          messageId,
          recipient,
          subject,
          sentAt: new Date(message.internalDate),
        },
      ];
    });
  }

  async readOriginal(messageId: string) {
    const query = new URLSearchParams({
      q: `rfc822msgid:${messageId}`,
      maxResults: '2',
    });
    const list = await this.request(
      '/messages?' + query,
      z.object({ messages: z.array(z.object({ id: z.string() })).default([]) }),
    );
    if (list.messages.length !== 1) return;
    const mail = await this.request(
      '/messages/' + encodeURIComponent(list.messages[0]!.id) + '?format=raw',
      z.object({ raw: z.string(), internalDate: z.coerce.number() }),
    );
    return {
      source: Buffer.from(mail.raw, 'base64url'),
      date: new Date(mail.internalDate),
    };
  }

  async pollReplies(since: Date): Promise<GmailReceivedReply[]> {
    const results: GmailReceivedReply[] = [];
    const query = new URLSearchParams({
      q: '-in:sent after:' + Math.floor(since.getTime() / 1000),
      maxResults: '100',
    });
    let nextPage: string | undefined;
    do {
      const list = await this.request(
        '/messages?' + query,
        z.object({
          messages: z
            .array(z.object({ id: z.string(), threadId: z.string() }))
            .default([]),
          nextPageToken: z.string().optional(),
        }),
      );
      for (const item of list.messages) {
        const message = await this.request(
          '/messages/' + encodeURIComponent(item.id) + '?format=raw',
          z.object({
            raw: z.string(),
            internalDate: z.coerce.number().int().nonnegative(),
          }),
        );
        const receivedAt = new Date(message.internalDate);
        if (receivedAt < since) continue;
        const parsed = await simpleParser(
          Buffer.from(message.raw, 'base64url'),
          { skipHtmlToText: false, skipImageLinks: true },
        );
        const sender = replyAddress(parsed.from?.value[0]?.address ?? '');
        if (!sender || sender === this.address) continue;
        const references = new Set<string>();
        for (const value of [
          parsed.inReplyTo,
          ...(Array.isArray(parsed.references)
            ? parsed.references
            : [parsed.references]),
        ]) {
          if (!value) continue;
          for (const match of value.match(/<[^<>\s]+@[^<>\s]+>/g) ?? [])
            references.add(match);
          const id = normalizeMessageId(value);
          if (id) references.add(id);
        }
        if (!references.size) continue;
        const messageId = normalizeMessageId(parsed.messageId);
        results.push({
          externalId: messageId
            ? 'imap:' + messageId
            : 'gmail:' + this.address + ':' + item.id,
          messageId,
          sender,
          references,
          threadId: item.threadId,
          receivedAt,
          body: (parsed.text ?? '').replaceAll('\0', '').slice(0, 4000),
          original: replyOriginal(parsed.subject, parsed.text, parsed.html),
          attachments: incomingFiles(parsed.attachments),
        });
      }
      nextPage = list.nextPageToken;
      if (nextPage) query.set('pageToken', nextPage);
    } while (nextPage);
    return results;
  }
}

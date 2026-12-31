import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { incomingFiles, mimeFiles, type OutgoingFiles } from './mail-files.js';
import type { GmailMailboxCredentials } from '@guangmo/database';
import {
  replyAddress,
  resolveThreading,
  type MailThreading,
} from './mail-threading.js';
import { replyOriginal } from './reply-original.js';

export class GmailTransportError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'GmailTransportError';
  }
}

function classifyGmailError(
  error: unknown,
  channel: 'smtp' | 'imap',
): GmailTransportError {
  const raw =
    error instanceof Error
      ? `${error.message} ${String((error as { response?: unknown }).response ?? '')} ${String((error as { responseText?: unknown }).responseText ?? '')}`
      : String(error);
  if (
    /535|534|authenticationfailed|invalid credentials|username and password not accepted|application-specific password|badcredentials|eauth/i.test(
      raw,
    )
  ) {
    return new GmailTransportError(
      'Google 认证失败：请确认已开启两步验证并使用正确的 16 位应用专用密码',
      false,
    );
  }
  if (channel === 'imap' && /imap|not enabled|disabled/i.test(raw)) {
    return new GmailTransportError(
      'IMAP 连接失败：请在 Gmail 设置中启用 IMAP 访问',
      false,
    );
  }
  if (
    /421|450|451|452|550 5\.4\.5|daily user sending limit|rate limit/i.test(raw)
  ) {
    return new GmailTransportError(
      'Google 发信频率或当日限额受限，稍后将自动重试',
      true,
    );
  }
  if (/etimedout|econnreset|econnrefused|enotfound|timeout|socket/i.test(raw)) {
    return new GmailTransportError(
      channel === 'smtp'
        ? '连接 Google SMTP 服务器超时，稍后将自动重试'
        : '连接 Google IMAP 服务器超时，稍后将自动重试',
      true,
    );
  }
  return new GmailTransportError(
    channel === 'smtp'
      ? 'Google SMTP 发送未完成，请检查邮箱状态与凭据'
      : 'Google IMAP 同步未完成，请检查邮箱状态与凭据',
    false,
  );
}

export function normalizeMessageId(
  raw: string | undefined | null,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^<[^<>\s]+@[^<>\s]+>$/.test(trimmed)) return trimmed;
  if (/^[^<>\s]+@[^<>\s]+$/.test(trimmed)) return `<${trimmed}>`;
  return null;
}

export type GmailReceivedReply = {
  attachments?: ReturnType<typeof incomingFiles>;
  externalId: string;
  messageId?: string | null;
  sender: string;
  references: Set<string>;
  body: string;
  original?: ReturnType<typeof replyOriginal>;
  receivedAt: Date;
  threadId?: string;
};

export type GmailSentReference = {
  gmailId: string;
  messageId: string;
  recipient: string;
  subject: string;
  sentAt: Date;
};

export type GmailClient = Pick<
  GmailSmtpImapClient,
  'verify' | 'pollReplies'
> & {
  send(...args: Parameters<GmailSmtpImapClient['send']>): Promise<{
    messageId: string;
    gmailId?: string;
  }>;
  sentReferences?(reply: GmailReceivedReply): Promise<GmailSentReference[]>;
};

export class GmailSmtpImapClient {
  constructor(
    private readonly config: {
      address: string;
      displayName: string;
      credentials: GmailMailboxCredentials;
    },
  ) {}

  private createSmtpTransport() {
    const { address, credentials } = this.config;
    return nodemailer.createTransport({
      host: credentials.smtpHost,
      port: credentials.smtpPort,
      secure: credentials.smtpPort === 465,
      auth: {
        user: address,
        pass: credentials.appPassword,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  }

  private createImapClient() {
    const { address, credentials } = this.config;
    return new ImapFlow({
      host: credentials.imapHost,
      port: credentials.imapPort,
      secure: credentials.imapPort === 993,
      auth: {
        user: address,
        pass: credentials.appPassword,
      },
      logger: false,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  }

  async verify(): Promise<void> {
    const transport = this.createSmtpTransport();
    try {
      await transport.verify();
    } catch (error) {
      throw classifyGmailError(error, 'smtp');
    } finally {
      transport.close();
    }

    const imap = this.createImapClient();
    try {
      await imap.connect();
      const lock = await imap.getMailboxLock('INBOX', { readOnly: true });
      lock.release();
      await imap.logout();
    } catch (error) {
      try {
        imap.close();
      } catch {
        // ignore close error
      }
      throw classifyGmailError(error, 'imap');
    }
  }

  async send(
    mail: {
      id: string;
      mailbox: string;
      recipient: string;
      subject: string;
      body: string;
      htmlBody?: string | null;
      attachments?: OutgoingFiles;
      unsubscribeUrl?: string;
    },
    threading?: MailThreading,
  ): Promise<{ messageId: string }> {
    const transport = this.createSmtpTransport();
    const safeName = this.config.displayName.replace(/["\r\n]/g, '').trim();
    const from = safeName
      ? `"${safeName}" <${this.config.address}>`
      : this.config.address;
    const resolved = resolveThreading(threading);
    try {
      const info = await transport.sendMail({
        from,
        replyTo: this.config.address,
        to: mail.recipient,
        subject: mail.subject,
        text: mail.body,
        attachments: mimeFiles(mail.attachments),
        ...(mail.htmlBody ? { html: mail.htmlBody } : {}),
        ...(resolved
          ? {
              inReplyTo: resolved.inReplyTo,
              references: resolved.references,
            }
          : {}),
      });
      const messageId =
        normalizeMessageId(info.messageId) ??
        `<outreach-${mail.id}@${this.config.address.split('@')[1] ?? 'mail.local'}>`;
      return { messageId };
    } catch (error) {
      throw classifyGmailError(error, 'smtp');
    } finally {
      transport.close();
    }
  }

  async readOriginal(messageId: string) {
    const imap = this.createImapClient();
    try {
      await imap.connect();
      await imap.mailboxOpen('INBOX', { readOnly: true });
      const ids = await imap.search(
        { header: { 'message-id': messageId } },
        { uid: true },
      );
      if (!ids || ids.length !== 1) return;
      const mail = await imap.fetchOne(
        ids[0]!,
        { source: true, internalDate: true },
        { uid: true },
      );
      if (!mail || !mail.source) return;
      return {
        source: mail.source,
        date: mail.internalDate instanceof Date ? mail.internalDate : undefined,
      };
    } finally {
      await imap.logout().catch(() => undefined);
    }
  }

  async pollReplies(since: Date): Promise<GmailReceivedReply[]> {
    const imap = this.createImapClient();
    const results: GmailReceivedReply[] = [];
    try {
      await imap.connect();
      const lock = await imap.getMailboxLock('INBOX', { readOnly: true });
      try {
        const uids = await imap.search({ since }, { uid: true });
        if (uids && uids.length > 0) {
          const recentUids = uids.slice(-50);
          for await (const msg of imap.fetch(
            recentUids,
            { uid: true, source: true, internalDate: true },
            { uid: true },
          )) {
            if (!msg.source) continue;
            const parsed = await simpleParser(msg.source, {
              skipImageLinks: true,
            });
            const receivedAt =
              parsed.date ??
              (msg.internalDate instanceof Date
                ? msg.internalDate
                : new Date());
            if (receivedAt.getTime() < since.getTime()) continue;
            const rawFrom =
              parsed.from?.value?.[0]?.address ?? parsed.from?.text ?? '';
            const sender = replyAddress(rawFrom);
            if (!sender || sender === this.config.address.toLowerCase())
              continue;

            const references = new Set<string>();
            const inReplyTo = normalizeMessageId(parsed.inReplyTo);
            if (inReplyTo) references.add(inReplyTo);
            const refsRaw = Array.isArray(parsed.references)
              ? parsed.references
              : parsed.references
                ? [parsed.references]
                : [];
            for (const ref of refsRaw) {
              for (const match of ref.match(/<[^<>\s]+@[^<>\s]+>/g) ?? []) {
                references.add(match);
              }
            }
            const parsedMsgId = normalizeMessageId(parsed.messageId);
            const externalId = parsedMsgId
              ? `imap:${parsedMsgId}`
              : `imap:uid:${this.config.address}:${msg.uid}`;
            const body = (parsed.text ?? '')
              .replaceAll('\0', '')
              .slice(0, 4000);
            results.push({
              attachments: incomingFiles(parsed.attachments),
              externalId,
              messageId: parsedMsgId,
              sender,
              references,
              body,
              original: replyOriginal(parsed.subject, parsed.text, parsed.html),
              receivedAt,
            });
          }
        }
      } finally {
        lock.release();
      }
      await imap.logout();
      return results;
    } catch (error) {
      try {
        imap.close();
      } catch {
        // ignore close error
      }
      throw classifyGmailError(error, 'imap');
    }
  }
}

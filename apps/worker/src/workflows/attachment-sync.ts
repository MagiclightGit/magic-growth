import { and, eq, isNull, sql } from 'drizzle-orm';
import { simpleParser } from 'mailparser';
import {
  decryptMailboxCredentials,
  outreach,
  type Database,
} from '@guangmo/database';
import { outreachMailConfig } from '@guangmo/contracts';
import { GmailApiClient } from './gmail-api.js';
import { GmailSmtpImapClient, normalizeMessageId } from './gmail.js';
import { incomingFiles } from './mail-files.js';
import { hasWriteAccess } from './outreach.js';
import { ResendOutreach, replyAddress } from './resend.js';

const { messages, replies, mailboxes, mailFiles } = outreach;
class SyncError extends Error {}
type Target = Pick<
  typeof replies.$inferSelect,
  'sender' | 'messageId' | 'externalId' | 'receivedAt'
>;
type Mailbox = typeof mailboxes.$inferSelect;

export function lookupMessageId(value: string) {
  const id = normalizeMessageId(value)?.slice(1, -1);
  return id && /^[-\w.+%=]+@[-\w.]+$/.test(id) ? id : undefined;
}

export async function readReplyFiles(target: Target, box: Mailbox) {
  if (!box.enabled || box.paused) throw new SyncError('原邮箱已停用或暂停');
  if (box.provider === 'resend') {
    const key = process.env.RESEND_API_KEY?.trim();
    if (
      !key ||
      !outreachMailConfig(process.env).addresses.includes(box.address) ||
      !target.externalId.startsWith('resend:')
    )
      throw new SyncError('请检查原邮箱配置');
    const client = new ResendOutreach(key);
    const id = target.externalId.slice(7);
    const original = await client.readReceived(id);
    if (
      original.id !== id ||
      replyAddress(original.from) !== target.sender ||
      !original.to.map(replyAddress).includes(box.address)
    )
      throw new SyncError('原邮件信息不匹配');
    if ((original.attachments?.length ?? 0) > 20)
      throw new SyncError('附件超过 20 个，请查看原邮箱');
    return client.files(id);
  }
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret || !box.credentialsEncrypted)
    throw new SyncError('请重新连接原邮箱');
  const id = lookupMessageId(
    target.messageId ?? target.externalId.replace(/^imap:/, ''),
  );
  if (!id) throw new SyncError('缺少可用的邮件标识，请查看原邮箱');
  const credentials = decryptMailboxCredentials(
    box.credentialsEncrypted,
    secret,
  );
  const client =
    'refreshToken' in credentials || 'delegated' in credentials
      ? new GmailApiClient(box.address, box.displayName, credentials)
      : new GmailSmtpImapClient({
          address: box.address,
          displayName: box.displayName,
          credentials,
        });
  const original = await client.readOriginal(id);
  if (!original) throw new SyncError('未找到唯一匹配的原邮件');
  const parsed = await simpleParser(original.source, { skipImageLinks: true });
  if (
    normalizeMessageId(parsed.messageId) !== `<${id}>` ||
    replyAddress(parsed.from?.value[0]?.address ?? '') !== target.sender ||
    ![original.date, parsed.date].some(
      (date) =>
        date && Math.abs(date.getTime() - target.receivedAt.getTime()) < 60000,
    )
  )
    throw new SyncError('原邮件信息不匹配');
  if (parsed.attachments.length > 20)
    throw new SyncError('附件超过 20 个，请查看原邮箱');
  return incomingFiles(parsed.attachments);
}

export function missingFiles(
  existing: Pick<typeof mailFiles.$inferSelect, 'filename' | 'content'>[],
  original: ReturnType<typeof incomingFiles>,
) {
  const remaining = [...existing];
  return original.filter((file) => {
    const index = remaining.findIndex(
      (saved) =>
        saved.filename === file.filename && saved.content === file.content,
    );
    if (index < 0) return true;
    remaining.splice(index, 1);
    return false;
  });
}

export async function pollAttachmentSync(db: Database) {
  const state = replies.attachmentSync;
  const task = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: replies.id,
        rootId: replies.rootId,
        externalId: replies.externalId,
        sender: replies.sender,
        messageId: replies.messageId,
        receivedAt: replies.receivedAt,
        product: messages.product,
        provider: messages.provider,
        address: messages.mailbox,
        sync: state,
      })
      .from(replies)
      .innerJoin(messages, eq(replies.rootId, messages.id))
      .where(
        sql`${state}->>'status'='queued' or (${state}->>'status'='running' and (${state}->>'at')::bigint < ${Date.now() - 300000})`,
      )
      .orderBy(sql`(${state}->>'at')::bigint`)
      .limit(1)
      .for('update', { of: replies, skipLocked: true });
    if (!row?.sync) return;
    const sync = {
      ...row.sync,
      status: 'running' as const,
      at: Date.now(),
      message: '正在读取原邮件',
    };
    await tx
      .update(replies)
      .set({ attachmentSync: sync })
      .where(eq(replies.id, row.id));
    return { ...row, sync };
  });
  if (!task) return;
  const { sync, id, product } = task;
  const current = and(eq(replies.id, id), eq(state, sync));
  try {
    if (
      !(await db.transaction((tx) => hasWriteAccess(tx, sync.actorId, product)))
    )
      throw new SyncError('产品权限已失效');
    const [box] = await db
      .select()
      .from(mailboxes)
      .where(
        and(
          eq(mailboxes.address, task.address),
          eq(mailboxes.provider, task.provider),
        ),
      );
    if (!box) throw new SyncError('原邮箱不可用');
    const files = await readReplyFiles(task, box);
    if (files.some((file) => !file.content))
      throw new SyncError('附件超过 10 MB 或下载失败，原附件已保留');
    await db.transaction(async (tx) => {
      const [locked] = await tx
        .select({ id: replies.id })
        .from(replies)
        .where(current)
        .for('update');
      if (!locked) return;
      if (!(await hasWriteAccess(tx, sync.actorId, product)))
        throw new SyncError('产品权限已失效');
      const existing = await tx
        .select()
        .from(mailFiles)
        .where(eq(mailFiles.replyId, id));
      const saved = existing.filter((file) => file.content);
      const added = missingFiles(saved, files);
      if (saved.length + added.length !== files.length)
        throw new SyncError('原附件列表有变化，已保留现有文件');
      if (files.length) {
        await tx
          .delete(mailFiles)
          .where(and(eq(mailFiles.replyId, id), isNull(mailFiles.content)));
        if (added.length)
          await tx.insert(mailFiles).values(
            added.map((file) => ({
              ...file,
              replyId: id,
              messageId: task.rootId,
            })),
          );
      }
      const message = !files.length
        ? '原邮件没有附件'
        : added.length
          ? `已补回 ${added.length} 个附件`
          : '附件已齐全';
      await tx
        .update(replies)
        .set({
          attachmentSync: { ...sync, status: 'done', message, at: Date.now() },
        })
        .where(current);
    });
  } catch (error) {
    await db
      .update(replies)
      .set({
        attachmentSync: {
          ...sync,
          status: 'failed',
          at: Date.now(),
          message:
            error instanceof SyncError
              ? error.message
              : '读取原邮件失败，请稍后重试',
        },
      })
      .where(current);
  }
}

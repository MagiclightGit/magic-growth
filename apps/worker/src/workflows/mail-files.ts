import { mailFileLimit, mailImageType } from '@guangmo/contracts';
import { outreach, type Database } from '@guangmo/database';
import { and, eq, isNull } from 'drizzle-orm';

export function incomingFiles(
  files: { filename?: string | null; content: Buffer | null; size: number }[],
) {
  let left = mailFileLimit;
  return files.slice(0, 20).map((file, index) => {
    const filename =
      file.filename
        ?.replace(/[/\\\p{Cc}\p{Cf}]/gu, '_')
        .trim()
        .slice(0, 160) || `附件-${index + 1}`;
    const content =
      file.content?.length && file.content.length <= left
        ? file.content.toString('base64')
        : null;
    if (content) left -= file.content!.length;
    return {
      filename,
      size: Math.min(2147483647, file.size),
      content,
      imageType: content ? mailImageType(content) : null,
    };
  });
}
export type OutgoingFiles = { filename: string; content: string }[];
export async function outgoingFiles(
  db: Database,
  id: string,
): Promise<OutgoingFiles> {
  const files = outreach.mailFiles;
  const rows = await db
    .select({ filename: files.filename, content: files.content })
    .from(files)
    .where(and(eq(files.messageId, id), isNull(files.replyId)))
    .orderBy(files.id);
  return rows.map(({ filename, content }) => {
    if (!content) throw new Error('附件不可用');
    return { filename, content };
  });
}
export function mimeFiles(files?: OutgoingFiles) {
  return files?.map(({ filename, content }) => ({
    filename,
    content: Buffer.from(content, 'base64'),
  }));
}

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { and, eq, lt } from 'drizzle-orm';
import { studio, type Database } from '@guangmo/database';
import { uploadMagicLightCloneMedia } from '@guangmo/agent';
import { tiktokImportInput, type ImportedClip } from '@guangmo/contracts';
import { canOperateStudio } from './video-remix.js';
import { getWorkerMagicLightSession } from './studio-clone.js';

const t = studio.tiktokImports;
export async function pollTikTok(db: Database, secret: string | undefined) {
  await db
    .update(t)
    .set({
      status: 'failed',
      error: '导入中断，请重新导入',
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(t.status, 'running'),
        lt(t.updatedAt, new Date(Date.now() - 600000)),
      ),
    );
  const row = await db.transaction(async (tx) => {
    const [next] = await tx
      .select()
      .from(t)
      .where(eq(t.status, 'queued'))
      .orderBy(t.updatedAt)
      .limit(1)
      .for('update', { skipLocked: true });
    if (!next) return;
    const [claim] = await tx
      .update(t)
      .set({ status: 'running', updatedAt: new Date() })
      .where(eq(t.id, next.id))
      .returning();
    return claim;
  });
  if (!row) return;
  const current = and(
    eq(t.id, row.id),
    eq(t.status, 'running'),
    eq(t.updatedAt, row.updatedAt),
  );
  const authorized = () => canOperateStudio(db, row.product, row.createdBy);
  let message = '请管理员检查 MagicLight 专属账号连接';
  let dir: string | undefined;
  try {
    if (!(await authorized())) {
      message = '产品授权已失效';
      throw new Error();
    }
    const input = tiktokImportInput.parse({
      link: row.link,
      product: row.product,
      start: row.start,
      seconds: row.seconds,
    });
    if (!secret || !(await getWorkerMagicLightSession(db, secret)))
      throw new Error();
    dir = await mkdtemp('/tmp/studio-tt-');
    message = input.link.startsWith('https://www.instagram.com/')
      ? '无法获取 Instagram 视频，请确认是无需登录的公开 Reel 或单视频帖，或改用本地上传'
      : '无法获取视频，请确认无需登录且平台允许下载，或改用本地上传';
    const { stdout } = await promisify(execFile)(
      '/opt/media/bin/python',
      [
        '-I',
        '/opt/media/tiktok.py',
        input.link,
        String(input.start),
        String(input.seconds),
      ],
      {
        cwd: dir,
        env: { PATH: '/usr/bin:/bin', HOME: dir },
        timeout: 300000,
        killSignal: 'SIGKILL',
        maxBuffer: 65536,
      },
    ).catch((e: NodeJS.ErrnoException) => {
      if (Number(e.code) === 4)
        message = '请使用单条公开视频，不支持合集、轮播或直播';
      if (Number(e.code) === 5)
        message = '未匹配到平台解析器，请换用视频原链接或本地上传';
      if (Number(e.code) === 6)
        message = '原片超过 100 MB，请先在本地裁剪后上传';
      if (Number(e.code) === 3)
        message = '转码失败或截取起点超出原片，请调整截取范围';
      if (e.code === 'ENOENT') message = 'Worker 未安装视频导入工具';
      throw e;
    });
    const meta = JSON.parse(stdout) as Pick<
      ImportedClip,
      'duration' | 'width' | 'height'
    >;
    const buffer = await readFile(`${dir}/clip.mp4`);
    if (
      !buffer.length ||
      buffer.length > 60 * 1024 ** 2 ||
      !(meta.duration > 0 && meta.duration <= 60.1)
    )
      throw new Error();
    message = '产品授权已失效';
    if (!(await authorized())) throw new Error();
    message = '转存到 MagicLight 失败，请检查连接后重试';
    const session = await getWorkerMagicLightSession(db, secret);
    if (!session) throw new Error();
    const { url } = await uploadMagicLightCloneMedia({
      ...session,
      remixProduct: row.product,
      extension: 'mp4',
      contentType: 'video/mp4',
      buffer,
    });
    await db
      .update(t)
      .set({
        status: 'ready',
        clip: { ...meta, url, size: buffer.length },
        updatedAt: new Date(),
      })
      .where(current);
  } catch {
    await db
      .update(t)
      .set({ status: 'failed', error: message, updatedAt: new Date() })
      .where(current);
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}

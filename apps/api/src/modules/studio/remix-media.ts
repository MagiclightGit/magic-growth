import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import {
  remixFormats,
  remixTypes,
  type RemixReference,
} from '@guangmo/contracts';

const formats: Record<string, [string, string]> = {
  jpg: ['jpeg_pipe', 'image/jpeg'],
  jpeg: ['jpeg_pipe', 'image/jpeg'],
  png: ['png_pipe', 'image/png'],
  webp: ['webp_pipe', 'image/webp'],
  mp4: ['mov', 'video/mp4'],
  mov: ['mov', 'video/quicktime'],
  m4v: ['mov', 'video/mp4'],
  webm: ['matroska', 'video/webm'],
  mp3: ['mp3', 'audio/mpeg'],
  wav: ['wav', 'audio/wav'],
};
const probe = z.object({
  streams: z.array(
    z.object({
      codec_type: z.string(),
      width: z.number().positive().optional(),
      height: z.number().positive().optional(),
      avg_frame_rate: z.string().optional(),
    }),
  ),
  format: z.object({ duration: z.coerce.number().positive().optional() }),
});

export async function inspectRemixMedia(buffer: Buffer, ext: string) {
  const type = remixTypes.find((t) => remixFormats[t].includes(ext));
  const format = formats[ext];
  if (!type || !format || !buffer.length || buffer.length > 60 * 1048576)
    throw new BadRequestException('素材类型或大小不支持');
  const dir = await mkdtemp(join(tmpdir(), 'remix-'));
  try {
    const path = join(dir, 'media.' + ext);
    await writeFile(path, buffer, { mode: 0o600 });
    const { stdout } = await promisify(execFile)(
      'ffprobe',
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-f',
        format[0],
        '-show_entries',
        'stream=codec_type,width,height,avg_frame_rate:format=duration',
        '-of',
        'json',
        path,
      ],
      { timeout: 10000, maxBuffer: 65536 },
    );
    const data = probe.parse(JSON.parse(stdout));
    const stream = data.streams.find(
      (s) => s.codec_type === (type === 'audio' ? 'audio' : 'video'),
    );
    if (!stream || (type !== 'audio' && (!stream.width || !stream.height)))
      throw new Error();
    const meta: Omit<RemixReference, 'url'> = { type, size: buffer.length };
    if (type !== 'audio') {
      meta.width = stream.width;
      meta.height = stream.height;
    }
    if (type !== 'image') {
      if (!data.format.duration || data.format.duration < 0.05)
        throw new Error();
      meta.duration = Math.round(data.format.duration * 10) / 10;
    }
    if (type === 'video') {
      const [n, d] = stream.avg_frame_rate?.split('/').map(Number) ?? [];
      if (n && d) meta.fps = n / d;
    }
    return { meta, contentType: format[1] };
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      throw new BadRequestException('服务端未安装 ffprobe，无法读取素材');
    throw new BadRequestException('无法读取素材，请检查文件格式、尺寸和时长');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

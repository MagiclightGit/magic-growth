import { z } from 'zod';
import {
  remixRatios,
  remixModel,
  type VideoRemixInput,
  type RemixConfig,
} from '@guangmo/contracts';
import { requestMagicLight, MagicLightApiError } from './magiclight-client.js';

export async function getRemixConfig(
  base: string,
  accessToken: string,
): Promise<RemixConfig> {
  const data = await requestMagicLight<unknown>(base, '/api/toolbox/config', {
    accessToken,
  });
  const { schemaVersion, video } = z
    .object({
      schemaVersion: z.number().int().positive(),
      video: z.object({
        modes: z.array(z.object({ id: z.string(), defaultModel: z.string() })),
        models: z.array(z.unknown()),
      }),
    })
    .parse(data);
  const preferred = video.modes.find(
    (m) => m.id === 'video_to_video',
  )?.defaultModel;
  if (!preferred) return { schemaVersion, models: [] };
  const models = video.models
    .flatMap((raw) => {
      const match = z
        .object({
          enabled: z.literal(true),
          id: z.string(),
          modes: z.array(z.string()),
          execution: z.object({ adapter: z.literal('multi-reference') }),
        })
        .safeParse(raw);
      if (!match.success || !match.data.modes.includes('video_to_video'))
        return [];
      return [
        { ...remixModel.parse(raw), preferred: match.data.id === preferred },
      ];
    })
    .sort((a, b) => Number(b.preferred) - Number(a.preferred));
  return { schemaVersion, models };
}
export function remixPayload(input: VideoRemixInput) {
  const audio = input.references
    .filter((r) => r.type === 'audio')
    .map(({ url, duration }) => ({ url, duration }));
  const image = input.references.find((r) => r.type === 'image');
  return {
    creationMode: 'video_to_video',
    schemaVersion: input.schemaVersion,
    sourceVideoUrl: input.sourceVideoUrl,
    ...(image ? { url: image.url } : {}),
    ...(audio.length
      ? {
          referenceAudioUrls: audio.map((a) => a.url),
          referenceAudioAssets: audio,
        }
      : {}),
    urls: [
      { type: 'video', url: input.sourceVideoUrl, duration: input.durationSec },
      ...input.references
        .filter((r) => r.type !== 'audio')
        .map(({ type, url, duration }) =>
          type === 'video' ? { type, url, duration } : { type, url },
        ),
    ],
    image2videoPrompt: input.prompt,
    image2videoProType: input.model,
    definition: input.resolution,
    duration: input.seconds,
    ratio:
      input.ratio === 'auto' ? undefined : remixRatios.indexOf(input.ratio) + 1,
  };
}
export async function createRemix(
  base: string,
  accessToken: string,
  input: VideoRemixInput,
) {
  const data = await requestMagicLight<unknown>(
    base,
    '/api/animated-image/create',
    { accessToken, method: 'POST', body: remixPayload(input) },
  );
  return z.object({ id: z.string().min(1) }).parse(data).id;
}
export async function queryRemix(
  base: string,
  accessToken: string,
  id: string,
  source: string,
) {
  const data = await requestMagicLight<unknown>(
    base,
    '/api/animated-image/query',
    { accessToken, method: 'POST', body: { ids: [id], page: 1, pageSize: 1 } },
  );
  const [task] = z
    .object({
      data: z.array(
        z.object({
          id: z.string(),
          taskType: z.number(),
          sourceVideoUrl: z.string(),
          videoUrl: z.string().nullish(),
          errorCode: z.string().nullish(),
        }),
      ),
    })
    .parse(data).data;
  if (!task || task.id !== id || task.sourceVideoUrl !== source)
    throw new MagicLightApiError('工具箱任务与源视频不匹配');
  if ([8, 11].includes(task.taskType)) return null;
  if (task.taskType === 4 && task.videoUrl?.startsWith('https://'))
    return { url: task.videoUrl, error: '' };
  return {
    url: null,
    error: `工具箱生成失败或未返回成片（${task.errorCode || task.taskType}）`,
  };
}

import { z } from 'zod';
import { productId } from './products.js';
import { studioMediaLink } from './studio.js';

export const remixRatios = [
  '9:16',
  '16:9',
  '3:4',
  '4:3',
  '1:1',
  '2:3',
  '3:2',
] as const;
export const videoRemixInput = z.strictObject({
  requestId: z.uuid(),
  product: productId,
  schemaVersion: z.number().int().positive(),
  title: z.string().trim().min(1).max(100),
  sourceVideoUrl: studioMediaLink,
  durationSec: z.number().positive().max(300),
  prompt: z.string().trim().min(1).max(10000),
  model: z.string().min(1).max(128),
  ratio: z.enum([...remixRatios, 'auto']),
  resolution: z.string().min(1).max(16),
  seconds: z.number().int().min(1).max(60),
});
export type VideoRemixInput = z.infer<typeof videoRemixInput>;
export const remixModel = z.object({
  modelId: z.string(),
  name: z.string(),
  prompt: z.object({ maxLength: z.number() }),
  references: z.object({
    video: z.object({
      extensions: z.array(z.string()),
      maxSizeBytes: z.number(),
      minDuration: z.number().optional(),
      maxDuration: z.number().optional(),
      maxTotalDuration: z.number().optional(),
      minSide: z.number().optional(),
      maxSide: z.number().optional(),
      minPixels: z.number().optional(),
      maxPixels: z.number().optional(),
      minRatio: z.number().optional(),
      maxRatio: z.number().optional(),
      minFps: z.number().optional(),
      maxFps: z.number().optional(),
      allowSquare: z.boolean().optional(),
    }),
  }),
  output: z.object({
    ratios: z.array(z.enum(remixRatios)),
    defaultRatio: z.string(),
    resolutions: z.array(z.string()).min(1),
    defaultResolution: z.string(),
    durations: z.array(z.number()).min(1),
    defaultDuration: z.number(),
    durationByResolution: z.record(z.string(), z.array(z.number())).default({}),
    automaticDuration: z.enum(['none', 'source-video']).default('none'),
  }),
});
export type RemixModel = z.infer<typeof remixModel>;
export interface RemixConfig {
  schemaVersion: number;
  models: RemixModel[];
}
export function remixDurations(
  model: RemixModel,
  resolution: string,
  source: number,
) {
  const out = model.output;
  const times = out.durationByResolution[resolution] ?? out.durations;
  if (out.automaticDuration !== 'source-video') return times;
  const target = Math.round(source || out.defaultDuration);
  return [
    times.reduce((a, b) =>
      Math.abs(b - target) < Math.abs(a - target) ? b : a,
    ),
  ];
}
export function remixIssue(config: RemixConfig, input: VideoRemixInput) {
  const model = config.models.find((m) => m.modelId === input.model);
  if (!model || config.schemaVersion !== input.schemaVersion)
    return '模型配置已更新，请刷新后重新选择';
  const {
    output: o,
    references: { video: v },
  } = model;
  if (
    !v.extensions.some((ext) =>
      new URL(input.sourceVideoUrl).pathname.toLowerCase().endsWith('.' + ext),
    )
  )
    return '当前模型不支持此视频格式';
  if (
    input.durationSec < (v.minDuration ?? 0) ||
    input.durationSec >
      Math.min(v.maxDuration ?? 300, v.maxTotalDuration ?? 300)
  )
    return '原片时长超出当前模型范围，请先裁剪或更换模型';
  if (input.prompt.length > model.prompt.maxLength)
    return '提示词过长，请精简后提交';
  if (
    !o.resolutions.includes(input.resolution) ||
    !remixDurations(model, input.resolution, input.durationSec).includes(
      input.seconds,
    ) ||
    !(o.ratios.length
      ? o.ratios.some((r) => r === input.ratio)
      : input.ratio === 'auto')
  )
    return '输出参数与当前模型不匹配，请重新选择';
}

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
const mediaLimits = z.object({
  maxCount: z.number().int().nonnegative().optional(),
  exclusiveMinFps: z.boolean().optional(),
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
});
export const remixFormats = {
  image: ['jpg', 'jpeg', 'png', 'webp'],
  video: ['mp4', 'mov', 'webm', 'm4v'],
  audio: ['mp3', 'wav'],
};
export const remixTypes = ['image', 'video', 'audio'] as const;
export const remixLabels = { image: '图片', video: '视频', audio: '音频' };
export const remixReference = z.strictObject({
  type: z.enum(remixTypes),
  url: studioMediaLink,
  size: z.number().int().positive(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  fps: z.number().positive().optional(),
  duration: z.number().positive().optional(),
});
export type RemixReference = z.infer<typeof remixReference>;
export const videoRemixInput = z.strictObject({
  requestId: z.uuid(),
  product: productId,
  schemaVersion: z.number().int().positive(),
  title: z.string().trim().min(1).max(100),
  sourceVideoUrl: studioMediaLink,
  references: z.array(remixReference).max(80).default([]),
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
    video: mediaLimits,
    image: mediaLimits.optional(),
    audio: mediaLimits.optional(),
    maxVisualCount: z.number().optional(),
    maxImagesWithVideo: z.number().optional(),
    maxCombinedDuration: z.number().optional(),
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
  references: RemixReference[] = [],
) {
  const out = model.output;
  const total =
    source +
    references.reduce(
      (sum, r) => sum + (r.type === 'video' ? (r.duration ?? 0) : 0),
      0,
    );
  const times = (out.durationByResolution[resolution] ?? out.durations).filter(
    (t) =>
      total + t <= (model.references.maxCombinedDuration ?? Infinity) + 1e-6,
  );
  if (!times.length) return [];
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
  const problem = remixReferenceIssue(
    model,
    input.references,
    input.durationSec,
    input.prompt,
  );
  if (problem) return problem;
  if (input.references.some((r) => r.url === input.sourceVideoUrl))
    return '原片不能重复添加为参考素材';
  if (input.prompt.length > model.prompt.maxLength)
    return '提示词过长，请精简后提交';
  if (
    !o.resolutions.includes(input.resolution) ||
    !remixDurations(
      model,
      input.resolution,
      input.durationSec,
      input.references,
    ).includes(input.seconds) ||
    !(o.ratios.length
      ? o.ratios.some((r) => r === input.ratio)
      : input.ratio === 'auto')
  )
    return '输出参数与当前模型不匹配，请重新选择';
}

export function remixLimit(model: RemixModel, type: RemixReference['type']) {
  const limits = model.references;
  const rule = limits[type];
  const count = rule?.maxCount ?? (type === 'video' ? 1 : 0);
  return {
    extensions: remixFormats[type].filter((ext) =>
      rule?.extensions.includes(ext),
    ),
    count: Math.max(
      0,
      type === 'image'
        ? Math.min(count, limits.maxImagesWithVideo ?? count)
        : type === 'video'
          ? count - 1
          : count,
    ),
    bytes: Math.min(rule?.maxSizeBytes ?? 0, 60 * 1048576),
  };
}
export function remixTokens(refs: RemixReference[]) {
  const counts = { image: 0, video: 1, audio: 0 };
  return refs.map(({ type }) => `@${type}${++counts[type]}`);
}
export function remixReferenceIssue(
  model: RemixModel,
  refs: RemixReference[],
  sourceSeconds: number,
  prompt = '',
) {
  const limits = model.references;
  if (new Set(refs.map((r) => r.url)).size !== refs.length)
    return '不能重复添加同一素材';
  if (
    1 + refs.filter((r) => r.type !== 'audio').length >
    (limits.maxVisualCount ?? Infinity)
  )
    return `原片、图片和视频合计最多 ${limits.maxVisualCount} 个`;
  for (const type of remixTypes) {
    const group = refs.filter((r) => r.type === type);
    const rule = limits[type];
    const limit = remixLimit(model, type);
    const label = remixLabels[type];
    if (group.length > limit.count)
      return `当前模型最多可添加 ${limit.count} 个参考${label}`;
    if (!rule) continue;
    let total = type === 'video' ? sourceSeconds : 0;
    for (const r of group) {
      const ext = new URL(r.url).pathname.split('.').pop()?.toLowerCase();
      if (!ext || !limit.extensions.includes(ext))
        return `参考${label}格式不支持`;
      if (r.size > limit.bytes)
        return `参考${label}超过 ${limit.bytes / 1048576} MB`;
      if (type !== 'audio') {
        const w = r.width,
          h = r.height;
        if (
          !w ||
          !h ||
          Math.min(w, h) < (rule.minSide ?? 0) ||
          Math.max(w, h) > (rule.maxSide ?? Infinity) ||
          w * h < (rule.minPixels ?? 0) ||
          w * h > (rule.maxPixels ?? Infinity) ||
          w / h < (rule.minRatio ?? 0) ||
          w / h > (rule.maxRatio ?? Infinity) ||
          (rule.allowSquare === false && w === h)
        )
          return `参考${label}尺寸或比例不符合当前模型要求`;
      }
      if (
        type === 'video' &&
        ((rule.minFps &&
          (!r.fps ||
            (rule.exclusiveMinFps
              ? r.fps <= rule.minFps
              : r.fps < rule.minFps))) ||
          (rule.maxFps && (!r.fps || r.fps > rule.maxFps)))
      )
        return '参考视频帧率不符合当前模型要求';
      if (type !== 'image') {
        if (
          !r.duration ||
          r.duration < (rule.minDuration ?? 0) ||
          r.duration > (rule.maxDuration ?? Infinity)
        )
          return `参考${label}时长不符合当前模型要求`;
        total += r.duration;
      }
    }
    if (total > (rule.maxTotalDuration ?? Infinity) + 1e-6)
      return `${label}总时长不能超过 ${rule.maxTotalDuration} 秒`;
  }
  const tokens = new Set(['@video1', ...remixTokens(refs)]);
  for (const token of prompt.match(/@(image|video|audio)\d+\b/gi) ?? [])
    if (!tokens.has(token.toLowerCase()))
      return `找不到引用 ${token}，请检查素材编号`;
}

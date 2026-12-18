import { afterEach, expect, it, vi } from 'vitest';
import {
  remixIssue,
  videoRemixInput,
  remixDurations,
} from '@guangmo/contracts';
import {
  remixPayload,
  queryRemix,
  createRemix,
  getRemixConfig,
} from './video-remix.js';
const input = videoRemixInput.parse({
  requestId: crypto.randomUUID(),
  schemaVersion: 1,
  product: 'p',
  title: '素材',
  sourceVideoUrl: 'https://cdn.example.org/source.mp4',
  durationSec: 7.3,
  prompt: '保留原片运镜',
  model: 'test',
  resolution: '720',
  seconds: 5,
  ratio: '9:16',
});
afterEach(() => vi.unstubAllGlobals());
it('keeps source duration separate from output and rejects empty instructions', () => {
  expect(videoRemixInput.safeParse({ ...input, prompt: ' ' }).success).toBe(
    false,
  );
  expect(remixPayload(input)).toMatchObject({
    creationMode: 'video_to_video',
    duration: 5,
    ratio: 1,
    image2videoPrompt: input.prompt,
    urls: [{ type: 'video', url: input.sourceVideoUrl, duration: 7.3 }],
  });
  expect(remixPayload({ ...input, ratio: 'auto' }).ratio).toBeUndefined();
});
it('filters incompatible models and checks version, limits and automatic duration', async () => {
  const model = {
    id: 'test',
    name: 'model',
    modelId: 'test',
    enabled: true,
    modes: ['video_to_video'],
    execution: { adapter: 'multi-reference' },
    references: {
      video: { maxSizeBytes: 10000, extensions: ['mp4'], maxDuration: 10 },
    },
    prompt: { maxLength: 100 },
    output: {
      defaultResolution: '720',
      resolutions: ['720'],
      durations: [5, 7],
      defaultDuration: 5,
      ratios: ['9:16'],
      defaultRatio: '9:16',
    },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        code: 200,
        data: {
          schemaVersion: 1,
          video: {
            modes: [{ id: 'video_to_video', defaultModel: 'test' }],
            models: [
              model,
              { ...model, enabled: false },
              { ...model, modes: ['text_to_video'] },
            ],
          },
        },
      }),
    ),
  );
  const config = await getRemixConfig('https://example.org', '');
  expect(config.models).toHaveLength(1);
  expect(remixIssue(config, input)).toBeUndefined();
  for (const patch of [
    { seconds: 10 },
    { schemaVersion: 2 },
    { model: 'unknown' },
    { durationSec: 12 },
  ])
    expect(remixIssue(config, { ...input, ...patch })).toBeTruthy();
  const first = config.models[0]!;
  first.output.automaticDuration = 'source-video';
  expect(remixDurations(first, '720', 7.3)).toEqual([7]);
});
it('rejects business errors and does not retry ambiguous creates', async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ code: 422, msg: 'invalid' }))
    .mockRejectedValueOnce(new Error());
  vi.stubGlobal('fetch', send);
  await expect(createRemix('https://example.org', '', input)).rejects.toThrow(
    'invalid',
  );
  await expect(createRemix('https://example.org', '', input)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(2);
});
it('polls by record ID and checks source identity before returning a video', async () => {
  const task = {
    id: '1',
    sourceVideoUrl: input.sourceVideoUrl,
    taskType: 8,
    videoUrl: 'https://cdn.example.org/out.mp4',
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ code: 200, data: { data: [task] } })),
  );
  const poll = () =>
    queryRemix('https://example.org', '', '1', input.sourceVideoUrl);
  expect(await poll()).toBeNull();
  task.taskType = 9;
  expect((await poll())?.url).toBeNull();
  task.taskType = 4;
  expect((await poll())?.url).toBe(task.videoUrl);
  task.id = '2';
  await expect(poll()).rejects.toThrow('不匹配');
});

it('preserves the source first and separates visual and audio uploads without leaking metadata', () => {
  const image = 'https://cdn.example.org/p.png',
    audio = 'https://cdn.example.org/a.mp3',
    video = 'https://cdn.example.org/v.mov';
  const payload = remixPayload({
    ...input,
    references: [
      { type: 'image', url: image, size: 42 },
      { type: 'audio', url: audio, duration: 4, size: 45 },
      { type: 'video', url: video, duration: 3, size: 52 },
    ],
  });
  expect(payload.url).toBe(image);
  expect(payload.urls).toEqual([
    { type: 'video', url: input.sourceVideoUrl, duration: 7.3 },
    { type: 'image', url: image },
    { type: 'video', url: video, duration: 3 },
  ]);
  expect(payload.referenceAudioUrls).toEqual([audio]);
  expect(payload.referenceAudioAssets).toEqual([{ url: audio, duration: 4 }]);
  expect(remixPayload(input)).not.toHaveProperty('referenceAudioAssets');
});

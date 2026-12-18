import { it, expect } from 'vitest';
import {
  remixDurations,
  remixModel,
  remixReferenceIssue,
  remixTokens,
  type RemixReference,
} from './video-remix.js';
const model = remixModel.parse({
  modelId: 'test',
  name: 'test',
  prompt: { maxLength: 500 },
  references: {
    image: {
      extensions: ['png'],
      maxCount: 5,
      maxSizeBytes: 200,
      minSide: 300,
      allowSquare: false,
    },
    video: {
      extensions: ['mp4'],
      maxCount: 2,
      maxSizeBytes: 200,
      minDuration: 2,
      maxTotalDuration: 12,
      minFps: 8,
      exclusiveMinFps: true,
    },
    audio: {
      extensions: ['mp3'],
      maxCount: 1,
      maxSizeBytes: 80,
      maxDuration: 6,
    },
    maxCombinedDuration: 18,
    maxVisualCount: 3,
    maxImagesWithVideo: 1,
  },
  output: {
    ratios: [],
    defaultRatio: 'auto',
    resolutions: ['720'],
    defaultResolution: '720',
    durations: [5, 10],
    defaultDuration: 5,
  },
});
const image: RemixReference = {
  type: 'image',
  width: 640,
  height: 480,
  url: 'https://cdn.example.org/1.png',
  size: 100,
};
const clip: RemixReference = {
  ...image,
  type: 'video',
  url: 'https://cdn.example.org/2.mp4',
  fps: 24,
  duration: 3,
};
const sound: RemixReference = {
  type: 'audio',
  url: 'https://cdn.example.org/3.mp3',
  duration: 4,
  size: 20,
};
it('numbers by type with source video reserved, checks mentions case-insensitively', () => {
  const refs = [image, sound, clip];
  expect(remixTokens(refs)).toEqual(['@image1', '@audio1', '@video2']);
  expect(
    remixReferenceIssue(
      model,
      refs,
      7,
      '@video1和@Video2，使用@Image1与@audio1',
    ),
  ).toBeUndefined();
  expect(remixReferenceIssue(model, refs, 7, '@image2')).toContain('@image2');
  expect(remixReferenceIssue(model, [image, image], 7)).toContain('重复');
});
it('applies mixed reference quotas, duration and file constraints', () => {
  expect(
    remixReferenceIssue(
      model,
      [image, { ...image, url: 'https://cdn.example.org/4.png' }],
      7,
    ),
  ).toContain('最多');
  for (const invalid of [
    { ...image, width: 480 },
    { ...image, width: 20 },
    { ...sound, size: 81 },
    { ...sound, duration: 7 },
    { ...clip, fps: 8 },
    { ...clip, duration: 6 },
    { ...image, url: sound.url },
  ])
    expect(remixReferenceIssue(model, [invalid], 7)).toBeTruthy();
  expect(
    remixReferenceIssue(
      model,
      [clip, { ...clip, url: 'https://cdn.example.org/4.mp4' }],
      4,
    ),
  ).toBeTruthy();
  expect(remixDurations(model, '720', 7, [clip, sound])).toEqual([5]);
  expect(remixDurations(model, '720', 7)).toEqual([5, 10]);
});
it('fails closed if an updated model drops audio support', () => {
  expect(
    remixReferenceIssue(
      { ...model, references: { ...model.references, audio: undefined } },
      [sound],
      5,
    ),
  ).toBeTruthy();
});

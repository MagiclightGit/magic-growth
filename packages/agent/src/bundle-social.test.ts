import { expect, it } from 'vitest';
import { socialPublish } from '@guangmo/contracts';
import { socialPayload } from './bundle-social.js';
const content = {
  title: 'test',
  caption: 'sample',
  synthetic: true,
  youtubePrivacy: 'PRIVATE',
  youtubeType: 'SHORT',
  tiktokPrivacy: 'SELF_ONLY',
} as const;
const target = { platform: 'FACEBOOK', account: 'a'.repeat(64) };
const request = {
  ...content,
  product: 'test',
  videoId: crypto.randomUUID(),
  revisionId: crypto.randomUUID(),
  scheduledAt: null,
  targets: [target],
};
it('rejects X, duplicate destinations and client-specified teams', () => {
  expect(socialPublish.safeParse(request).success).toBe(true);
  for (const input of [
    { teamId: 'other' },
    { targets: [target, target] },
    { targets: [{ ...target, platform: 'TWITTER' }] },
    { targets: [{ ...target, platform: 'TIKTOK' }], tiktokPrivacy: null },
  ])
    expect(socialPublish.safeParse({ ...request, ...input }).success).toBe(
      false,
    );
});
it('uses video formats and explicit privacy', () => {
  for (const platform of ['INSTAGRAM', 'FACEBOOK'] as const)
    expect(socialPayload(platform, content, 'id')).toMatchObject({
      type: 'REEL',
      uploadIds: ['id'],
    });
  expect(socialPayload('TIKTOK', content, 'id')).toMatchObject({
    type: 'VIDEO',
    privacy: 'SELF_ONLY',
  });
  expect(socialPayload('YOUTUBE', content, 'id')).toMatchObject({
    type: 'SHORT',
    privacy: 'PRIVATE',
  });
});

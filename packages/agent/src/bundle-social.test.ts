import { expect, it, vi } from 'vitest';
import { manualVideoInput, socialPublish } from '@guangmo/contracts';
import { BundleSocial, socialPayload } from './bundle-social.js';
it('separates routing IDs from cross-team identity and fails closed without a stable ID', async () => {
  const client = new BundleSocial('test');
  async function read(teamId: string, externalId?: string) {
    vi.stubGlobal('fetch', async () =>
      Response.json({
        id: teamId,
        socialAccounts: [
          { id: `link-${teamId}`, type: 'TIKTOK', teamId, externalId },
        ],
      }),
    );
    return (await client.accounts(teamId))[0]!;
  }
  try {
    const first = await read('first', 'creator');
    const second = await read('second', 'creator');
    expect(first.account).not.toBe(second.account);
    expect(first.identity).toBeTruthy();
    expect(first.identity).toEqual(second.identity);
    expect((await read('third')).identity).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
const content = {
  title: 'test',
  caption: 'sample',
  synthetic: true,
  youtubePrivacy: 'PRIVATE',
  youtubeType: 'SHORT',
  tiktokPrivacy: 'SELF_ONLY',
} as const;
const target = { platform: 'FACEBOOK', account: 'a'.repeat(64) };
it('requires a scoped HTTPS manual import, without client-selected ownership or status', () => {
  const video = {
    title: '测试',
    product: 'test',
    mediaUrl: 'https://cdn.example.org/movie.mp4',
  };
  expect(manualVideoInput.safeParse(video).success).toBe(true);
  for (const invalid of [
    { product: '' },
    { actor: 'other' },
    { productionState: 'ready' },
    { mediaUrl: 'http://example.com/movie.mp4' },
    { mediaUrl: 'https://127.0.0.1/movie.mp4' },
    { coverUrl: 'file:///tmp/a.png' },
  ])
    expect(manualVideoInput.safeParse({ ...video, ...invalid }).success).toBe(
      false,
    );
});
it('maps uploaded covers and accepts only supported platform overrides', () => {
  const coverUrl = 'https://cdn.example.org/cover.jpg';
  for (const platform of [
    'FACEBOOK',
    'INSTAGRAM',
    'TIKTOK',
    'YOUTUBE',
  ] as const)
    expect(
      socialPayload(platform, { ...content, coverUrl }, 'video'),
    ).toMatchObject({ thumbnail: coverUrl });
  expect(
    socialPublish.safeParse({
      ...request,
      captions: { FACEBOOK: 'hello #tag' },
    }).success,
  ).toBe(true);
  expect(
    socialPublish.safeParse({ ...request, captions: { X: 'invalid' } }).success,
  ).toBe(false);
});
const request = {
  ...content,
  product: 'test',
  videoId: crypto.randomUUID(),
  revisionId: crypto.randomUUID(),
  scheduledAt: null,
  targets: [target],
};
it('accepts multiple distinct accounts on one platform', () => {
  const targets = ['a', 'b', 'c', 'd', 'e'].map((key) => ({
    platform: 'TIKTOK',
    account: key.repeat(64),
  }));
  expect(socialPublish.safeParse({ ...request, targets }).success).toBe(true);
});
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
it('requires a public title only for YouTube, including mixed posts', () => {
  const youtube = { ...target, platform: 'YOUTUBE' };
  expect(
    socialPublish.safeParse({ ...request, title: undefined }).success,
  ).toBe(true);
  expect(
    socialPublish.safeParse({
      ...request,
      title: '  ',
      targets: [target, youtube],
    }).success,
  ).toBe(false);
  expect(
    socialPublish.safeParse({ ...request, caption: '', targets: [youtube] })
      .success,
  ).toBe(true);
  expect(
    socialPublish.safeParse({
      ...request,
      caption: ' ',
      targets: [target, youtube],
    }).success,
  ).toBe(false);
  expect(
    socialPublish.safeParse({
      ...request,
      caption: '',
      captions: { FACEBOOK: 'Reel #tag' },
      targets: [target, youtube],
    }).success,
  ).toBe(true);
});
it('does not substitute a title for a missing caption', () => {
  for (const platform of ['INSTAGRAM', 'FACEBOOK', 'TIKTOK'] as const) {
    expect(
      socialPayload(platform, { ...content, caption: '' }, 'id').text,
    ).toBe('');
    expect(socialPayload(platform, content, 'id').text).toBe(content.caption);
  }
  expect(socialPayload('YOUTUBE', content, 'id')).toMatchObject({
    text: content.title,
    description: content.caption,
  });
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

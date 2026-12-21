import { it, expect } from 'vitest';
import {
  publicVideoLink,
  tiktokImportInput,
  tiktokLink,
} from './tiktok-import.js';
it('deduplicates YouTube shares and preserves other platform video identifiers', () => {
  for (const path of [
    'youtu.be/BaW_jenozKc?si=test',
    'www.youtube.com/shorts/BaW_jenozKc',
    'm.youtube.com/watch?v=BaW_jenozKc&list=abc',
  ]) {
    expect(publicVideoLink(`https://${path}`)).toBe(
      'https://www.youtube.com/watch?v=BaW_jenozKc',
    );
  }
  for (const path of [
    'www.facebook.com/watch/?v=123456789',
    'www.pinterest.com/pin/123456789/',
    'x.com/user/status/123456789',
    'www.douyin.com/video/123456789',
    'www.xiaohongshu.com/explore/6541509f000000001e02ebdb',
    'www.bilibili.com/video/BV1xx411c7mD/',
  ]) {
    expect(publicVideoLink(`https://${path}`)).toBe(`https://${path}`);
  }
  expect(publicVideoLink('https://vimeo.com/123456?utm_source=feed')).toBe(
    'https://vimeo.com/123456',
  );
});
it('rejects non-public URL shapes before enqueueing', () => {
  for (const host of [
    '127.0.0.1',
    '[::1]',
    'localhost',
    'host.local',
    'user:pw@vimeo.com',
    'vimeo.com:8443',
    'youtube.com/playlist?list=abc',
    'vimeo.com\\@example.org',
  ]) {
    expect(publicVideoLink(`https://${host}/123456`)).toBeUndefined();
  }
});
it('normalizes Instagram permalinks before queuing clips', () => {
  for (const path of ['reel', 'reels', 'artist.name/reel', 'p', 'tv']) {
    const result = tiktokImportInput.parse({
      product: 'magic',
      link: `https://instagram.com/${path}/AbC_123-xyz/?igsh=123#test`,
      start: 4,
      seconds: 8,
    });
    expect(result).toMatchObject({
      link: `https://www.instagram.com/${path.includes('reel') ? 'reel' : path}/AbC_123-xyz/`,
      start: 4,
      seconds: 8,
    });
  }
});
it('rejects profiles, stories, audio, short shares and non-platform hosts', () => {
  for (const path of [
    'artist',
    'stories/abc/123456',
    'reels/audio/123456',
    'share/reel/123456',
    '../p/123456',
    'reel/123456/extra',
  ])
    expect(
      publicVideoLink('https://www.instagram.com/' + path),
    ).toBeUndefined();
  expect(
    publicVideoLink('https://instagram.com.example.org/reel/123456'),
  ).toBeUndefined();
  expect(
    publicVideoLink('https://user@instagram.com/p/123456'),
  ).toBeUndefined();
});
const link =
  'https://www.tiktok.com/@danielsilva.tattoos/video/7379787347937758507';
it('normalizes tracking parameters and accepts TikTok share links', () => {
  expect(tiktokLink(link + '?q=tattoo&t=99')).toBe(link);
  expect(tiktokLink('https://vm.tiktok.com/Zabcdef/')).toBe(
    'https://vm.tiktok.com/Zabcdef',
  );
});
it('rejects unrelated hosts, profiles and invalid cuts', () => {
  for (const url of [
    'http://127.0.0.1/',
    link.replace('.com', '.com.example.org'),
    link.replace('www.', 'user@www.'),
    'https://www.tiktok.com/@test',
    link + '/../x',
  ])
    expect(tiktokLink(url)).toBeUndefined();
  const data = { product: 'magic', link };
  expect(tiktokImportInput.parse(data).seconds).toBe(60);
  for (const cut of [
    { start: -1 },
    { seconds: 61 },
    { seconds: 0 },
    { start: 0.2 },
  ])
    expect(tiktokImportInput.safeParse({ ...data, ...cut }).success).toBe(
      false,
    );
});

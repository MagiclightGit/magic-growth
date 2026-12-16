import { it, expect } from 'vitest';
import { tiktokImportInput, tiktokLink } from './tiktok-import.js';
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

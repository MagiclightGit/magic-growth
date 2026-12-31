import { expect, it } from 'vitest';
import { studioMediaLink } from './studio.js';

it('rejects empty, incomplete and restricted video links without throwing', () => {
  for (const value of [
    '',
    ' ',
    'https://',
    'not a URL',
    'http://example.org/video.mp4',
    'https://user@example.org/video.mp4',
    'https://media.local/video.mp4',
  ]) {
    expect(studioMediaLink.safeParse(value).success).toBe(false);
  }
  const valid = 'https://cdn.example.org/video.mp4';
  expect(studioMediaLink.safeParse(valid).success).toBe(true);
});

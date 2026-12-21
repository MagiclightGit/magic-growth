import { it, expect } from 'vitest';
import { missingFiles, lookupMessageId } from './attachment-sync.js';
import { incomingFiles } from './mail-files.js';

it('preserves Gmail message IDs with equals signs for exact lookup', () => {
  expect(lookupMessageId('<CA+foo=bar==@mail.gmail.com>')).toBe(
    'CA+foo=bar==@mail.gmail.com',
  );
  expect(lookupMessageId('foo@example.org')).toBe('foo@example.org');
  for (const value of [
    '',
    'foo@example.org from:other',
    'foo@bar@baz',
    'uid:foo@example.org:42',
  ])
    expect(lookupMessageId(value)).toBeUndefined();
});

it('keeps distinct same-name attachments and does not duplicate on retry', () => {
  const files = incomingFiles(
    ['a', 'b', 'a'].map((content) => ({
      filename: 'outline.pdf',
      size: 1,
      content: Buffer.from(content),
    })),
  );
  expect(missingFiles(files, files)).toEqual([]);
  expect(missingFiles([files[0]!], files)).toEqual(files.slice(1));
  expect(missingFiles([], [])).toEqual([]);
});

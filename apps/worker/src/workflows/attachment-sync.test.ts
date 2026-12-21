import { it, expect } from 'vitest';
import { missingFiles } from './attachment-sync.js';
import { incomingFiles } from './mail-files.js';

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

import { describe, expect, it } from 'vitest';
import nodemailer from 'nodemailer';
import { simpleParser } from 'mailparser';
import { mailFileLimit, replyFiles } from '@guangmo/contracts';
import { incomingFiles, mimeFiles } from './mail-files.js';

describe('mail attachments', () => {
  it('round trips Unicode filenames, binary data and embedded images through MIME', async () => {
    const content = Buffer.from('89504e470d0a1a0a00010203', 'hex');
    const transport = nodemailer.createTransport({
      streamTransport: true,
      buffer: true,
    });
    const { message } = await transport.sendMail({
      from: 'test@example.org',
      to: 'user@example.org',
      html: '<img src="cid:preview">',
      attachments: [
        { filename: '截图.png', content, cid: 'preview' },
        ...mimeFiles([{ filename: '文档.pdf', content: 'AAEC' }])!,
      ],
    });
    const parsed = await simpleParser(message, { skipImageLinks: true });
    const files = incomingFiles(parsed.attachments);
    expect(files).toContainEqual(
      expect.objectContaining({
        filename: '截图.png',
        content: content.toString('base64'),
        imageType: 'image/png',
      }),
    );
    expect(files).toContainEqual(
      expect.objectContaining({
        filename: '文档.pdf',
        content: 'AAEC',
        imageType: null,
      }),
    );
  });
  it('does not render disguised markup or retain oversized content', () => {
    const [fake, large] = incomingFiles([
      { filename: '../file.png', content: Buffer.from('<html>'), size: 6 },
      {
        filename: 'large',
        content: Buffer.alloc(mailFileLimit),
        size: mailFileLimit,
      },
    ]);
    expect(fake?.imageType).toBeNull();
    expect(fake?.filename).not.toContain('/');
    expect(large?.content).toBeNull();
  });
  it('rejects invalid and excessive reply files', () => {
    const file = { filename: '文档.pdf', content: 'YWJj' };
    expect(replyFiles.safeParse([file]).success).toBe(true);
    for (const files of [
      [{ ...file, filename: 'a\r\nb.pdf' }],
      [{ ...file, content: '?' }],
      Array(9).fill(file),
      [{ ...file, filename: 'a.exe' }],
    ])
      expect(replyFiles.safeParse(files).success).toBe(false);
  });
});

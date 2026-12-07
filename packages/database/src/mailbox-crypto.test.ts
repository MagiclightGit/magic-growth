import { describe, expect, it } from 'vitest';
import {
  decryptMailboxCredentials,
  encryptMailboxCredentials,
} from './mailbox-crypto.js';

describe('mailbox credential encryption', () => {
  const secret = 'test-secret-for-outreach-mailbox-encryption-32-chars';

  it('persists separate encrypted OAuth credentials for each mailbox', () => {
    const first = { refreshToken: 'test-refresh-token-first' };
    const second = { refreshToken: 'test-refresh-token-second' };
    const firstPayload = encryptMailboxCredentials(first, secret);
    const secondPayload = encryptMailboxCredentials(second, secret);
    expect(firstPayload).not.toContain(first.refreshToken);
    expect(secondPayload).not.toContain(second.refreshToken);
    expect(decryptMailboxCredentials(firstPayload, secret)).toEqual(first);
    expect(decryptMailboxCredentials(secondPayload, secret)).toEqual(second);
  });
  it('round-trips Gmail SMTP/IMAP credentials securely', () => {
    const encrypted = encryptMailboxCredentials(
      {
        appPassword: 'abcd efgh ijkl mnop',
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        imapHost: 'imap.gmail.com',
        imapPort: 993,
      },
      secret,
    );
    expect(encrypted.startsWith('v1.')).toBe(true);
    expect(encrypted).not.toContain('abcd');
    const decrypted = decryptMailboxCredentials(encrypted, secret);
    expect(decrypted).toEqual({
      appPassword: 'abcd efgh ijkl mnop',
      smtpHost: 'smtp.gmail.com',
      smtpPort: 465,
      imapHost: 'imap.gmail.com',
      imapPort: 993,
    });
  });

  it('rejects decryption with wrong secret or tampered payload', () => {
    const encrypted = encryptMailboxCredentials(
      {
        appPassword: 'abcdefghijklmnop',
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        imapHost: 'imap.gmail.com',
        imapPort: 993,
      },
      secret,
    );
    expect(() =>
      decryptMailboxCredentials(
        encrypted,
        'wrong-secret-32-characters-long-xxxx',
      ),
    ).toThrow();
    const parts = encrypted.split('.');
    const flipped = (parts[3]![0] === 'A' ? 'B' : 'A') + parts[3]!.slice(1);
    const tampered = [parts[0], parts[1], parts[2], flipped].join('.');
    expect(() => decryptMailboxCredentials(tampered, secret)).toThrow();
  });
});

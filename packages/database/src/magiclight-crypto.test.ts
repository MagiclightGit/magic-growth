import { describe, expect, it } from 'vitest';
import {
  decryptMagicLightCredentials,
  encryptMagicLightCredentials,
} from './magiclight-crypto.js';

describe('magiclight-crypto', () => {
  const secret = 'test-better-auth-secret-at-least-32-chars-long';

  it('round-trips MagicLight credentials with AES-256-GCM', () => {
    const encrypted = encryptMagicLightCredentials(
      {
        refreshToken: 'ml-refresh-token-1234567890',
        accessToken: 'ml-access-token-abc',
        accessTokenExpiresAt: '2026-12-10T12:00:00.000Z',
      },
      secret,
    );
    expect(encrypted).not.toContain('ml-refresh-token');
    expect(encrypted).not.toContain('ml-access-token');

    const decrypted = decryptMagicLightCredentials(encrypted, secret);
    expect(decrypted).toEqual({
      refreshToken: 'ml-refresh-token-1234567890',
      accessToken: 'ml-access-token-abc',
      accessTokenExpiresAt: '2026-12-10T12:00:00.000Z',
    });
  });

  it('rejects tampering or wrong secret', () => {
    const encrypted = encryptMagicLightCredentials(
      { refreshToken: 'ml-refresh-token-1234567890' },
      secret,
    );
    expect(() =>
      decryptMagicLightCredentials(
        encrypted,
        'different-secret-at-least-32-chars-long',
      ),
    ).toThrow();
  });
});

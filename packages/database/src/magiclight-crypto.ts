import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

export type MagicLightCredentials = {
  refreshToken: string;
  accessToken?: string;
  accessTokenExpiresAt?: string;
};

function deriveKey(secret: string): Buffer {
  const trimmed = secret.trim();
  if (trimmed.length < 16) {
    throw new Error('缺少有效的加密密钥（BETTER_AUTH_SECRET）');
  }
  return createHash('sha256')
    .update('guangmo:magiclight-connection:v1:')
    .update(trimmed)
    .digest();
}

function normalize(raw: Partial<MagicLightCredentials>): MagicLightCredentials {
  const refreshToken = String(raw.refreshToken ?? '').trim();
  if (refreshToken.length < 10) {
    throw new Error('MagicLight refreshToken 无效');
  }
  const accessToken =
    typeof raw.accessToken === 'string' && raw.accessToken.trim()
      ? raw.accessToken.trim()
      : undefined;
  const accessTokenExpiresAt =
    typeof raw.accessTokenExpiresAt === 'string' &&
    raw.accessTokenExpiresAt.trim()
      ? raw.accessTokenExpiresAt.trim()
      : undefined;
  return { refreshToken, accessToken, accessTokenExpiresAt };
}

export function encryptMagicLightCredentials(
  credentials: MagicLightCredentials,
  secret: string,
): string {
  const validated = normalize(credentials);
  const key = deriveKey(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(validated), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

export function decryptMagicLightCredentials(
  payload: string,
  secret: string,
): MagicLightCredentials {
  const parts = payload.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('MagicLight 凭据格式无效');
  }
  const [, ivRaw, tagRaw, dataRaw] = parts;
  const key = deriveKey(secret);
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivRaw!, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tagRaw!, 'base64url'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(dataRaw!, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
  return normalize(JSON.parse(plaintext) as Partial<MagicLightCredentials>);
}

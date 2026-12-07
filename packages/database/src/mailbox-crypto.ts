import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

export type GmailMailboxCredentials = {
  appPassword: string;
  smtpHost: string;
  smtpPort: number;
  imapHost: string;
  imapPort: number;
};

type GmailOAuthCredentials = { refreshToken: string };
type GmailDelegationCredentials = { delegated: true };
type MailboxCredentials =
  GmailMailboxCredentials | GmailOAuthCredentials | GmailDelegationCredentials;
type RawMailboxCredentials = Partial<
  GmailMailboxCredentials & GmailOAuthCredentials & GmailDelegationCredentials
>;

function normalizeCredentials(raw: RawMailboxCredentials): MailboxCredentials {
  if (raw.delegated === true) return { delegated: true };
  if (raw.refreshToken !== undefined) {
    if (typeof raw.refreshToken !== 'string' || !raw.refreshToken.trim())
      throw new Error('Google 授权凭据无效');
    return { refreshToken: raw.refreshToken };
  }
  const appPassword = String(raw.appPassword ?? '').trim();
  const smtpHost = String(raw.smtpHost ?? 'smtp.gmail.com').trim();
  const smtpPort = Number(raw.smtpPort ?? 465);
  const imapHost = String(raw.imapHost ?? 'imap.gmail.com').trim();
  const imapPort = Number(raw.imapPort ?? 993);
  if (appPassword.length < 8 || appPassword.length > 128) {
    throw new Error('应用专用密码长度无效');
  }
  if (!smtpHost || !imapHost) {
    throw new Error('SMTP/IMAP 服务器地址无效');
  }
  if (
    !Number.isInteger(smtpPort) ||
    smtpPort < 1 ||
    smtpPort > 65535 ||
    !Number.isInteger(imapPort) ||
    imapPort < 1 ||
    imapPort > 65535
  ) {
    throw new Error('SMTP/IMAP 端口无效');
  }
  return { appPassword, smtpHost, smtpPort, imapHost, imapPort };
}

function deriveKey(secret: string): Buffer {
  const trimmed = secret.trim();
  if (trimmed.length < 16) {
    throw new Error('缺少有效的加密密钥（BETTER_AUTH_SECRET）');
  }
  return createHash('sha256')
    .update('guangmo:outreach-mailbox-credentials:v1:')
    .update(trimmed)
    .digest();
}

export function encryptMailboxCredentials(
  credentials:
    | (Partial<GmailMailboxCredentials> & { appPassword: string })
    | GmailOAuthCredentials
    | GmailDelegationCredentials,
  secret: string,
): string {
  const validated = normalizeCredentials(credentials);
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

export function decryptMailboxCredentials(
  payload: string,
  secret: string,
): MailboxCredentials {
  const parts = payload.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('发件箱凭据格式无效');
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
  return normalizeCredentials(JSON.parse(plaintext) as RawMailboxCredentials);
}

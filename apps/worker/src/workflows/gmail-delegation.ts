import { z } from 'zod';
import { GmailTransportError } from './gmail.js';

export async function delegatedGmailGrant(address: string) {
  const signer = process.env.GMAIL_DELEGATION_SERVICE_ACCOUNT?.trim();
  const allowed = (process.env.GMAIL_DELEGATION_MAILBOXES ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase());
  if (!signer || !allowed.includes(address))
    throw new GmailTransportError('此邮箱未配置 Google Workspace 全域委派');

  try {
    const metadata = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      {
        headers: { 'Metadata-Flavor': 'Google' },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!metadata.ok) throw new Error('Metadata token unavailable');
    const { access_token: accessToken } = z
      .object({ access_token: z.string().min(1) })
      .parse(await metadata.json());
    const now = Math.floor(Date.now() / 1000);
    const response = await fetch(
      'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' +
        encodeURIComponent(signer) +
        ':signJwt',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + accessToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          payload: JSON.stringify({
            iss: signer,
            sub: address,
            scope:
              'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly',
            aud: 'https://oauth2.googleapis.com/token',
            iat: now,
            exp: now + 300,
          }),
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      },
    );
    if (response.status === 403)
      throw new GmailTransportError('虚拟机缺少 Google 委派签名权限');
    if (!response.ok) throw new Error('IAM signing unavailable');
    const { signedJwt } = z
      .object({ signedJwt: z.string().min(1) })
      .parse(await response.json());
    return {
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: signedJwt,
    };
  } catch (error) {
    if (error instanceof GmailTransportError) throw error;
    throw new GmailTransportError(
      'Google 委派签名暂不可用，后台将继续检查',
      true,
    );
  }
}

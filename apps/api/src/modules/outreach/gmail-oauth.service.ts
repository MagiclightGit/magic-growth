import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { gmailMailboxOAuthInput, productId } from '@guangmo/contracts';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { MailService } from './mail.service.js';

export const gmailOAuthPath = '/api/outreach/mailboxes/gmail/oauth/callback';
export const gmailOAuthCookie = 'guangmo_gmail_oauth';
export const gmailOAuthLifetime = 10 * 60 * 1000;
const scopes = [
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.readonly',
];
const flow = gmailMailboxOAuthInput.extend({
  product: productId,
  member: z.string(),
  state: z.string(),
  verifier: z.string(),
  expires: z.number(),
});
export const gmailOAuthStartInput = gmailMailboxOAuthInput.extend({
  product: productId,
});

@Injectable()
export class GmailOAuthService {
  constructor(@Inject(MailService) private readonly mail: MailService) {}

  private config() {
    const { GMAIL_OAUTH_CLIENT_ID: id, GMAIL_OAUTH_CLIENT_SECRET: secret } =
      env;
    if (!id || !secret)
      throw new ServiceUnavailableException('尚未配置 Google 授权客户端');
    return {
      id,
      secret,
      callback: new URL(gmailOAuthPath, env.WEB_ORIGIN).href,
    };
  }

  private sign(raw: string) {
    return createHmac('sha256', env.BETTER_AUTH_SECRET)
      .update('outreach-gmail-oauth:')
      .update(raw)
      .digest();
  }

  start(input: z.infer<typeof gmailOAuthStartInput>, member: string) {
    const config = this.config();
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const raw = Buffer.from(
      JSON.stringify({
        ...input,
        member,
        state,
        verifier,
        expires: Date.now() + gmailOAuthLifetime,
      }),
    ).toString('base64url');
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: config.id,
      redirect_uri: config.callback,
      response_type: 'code',
      access_type: 'offline',
      prompt: 'consent',
      login_hint: input.address,
      scope: scopes.join(' '),
      state,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    }).toString();
    return {
      url: url.href,
      cookie: raw + '.' + this.sign(raw).toString('base64url'),
    };
  }

  read(cookie: string | undefined, state: unknown, member: string) {
    const [raw, signature] = cookie?.split('.') ?? [];
    if (!raw || !signature) return;
    const decoded = Buffer.from(signature, 'base64url');
    if (decoded.length !== 32 || !timingSafeEqual(decoded, this.sign(raw)))
      return;
    const data = flow.safeParse(
      JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')),
    );
    if (
      data.success &&
      data.data.state === state &&
      data.data.member === member &&
      data.data.expires > Date.now()
    )
      return data.data;
  }

  async connect(input: z.infer<typeof flow>, code: string) {
    const config = this.config();
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: config.id,
        client_secret: config.secret,
        redirect_uri: config.callback,
        code_verifier: input.verifier,
        code,
      }),
      signal: AbortSignal.timeout(12000),
      redirect: 'error',
    });
    if (!tokenResponse.ok) return 'failed';
    const token = z
      .object({
        access_token: z.string().min(1),
        refresh_token: z.string().min(1),
        scope: z.string(),
      })
      .safeParse(await tokenResponse.json());
    if (
      !token.success ||
      !scopes.every((scope) => token.data.scope.split(' ').includes(scope))
    )
      return 'incomplete';
    const profile = await fetch(
      'https://gmail.googleapis.com/gmail/v1/users/me/profile',
      {
        headers: { Authorization: 'Bearer ' + token.data.access_token },
        signal: AbortSignal.timeout(12000),
        redirect: 'error',
      },
    );
    if (!profile.ok) return 'failed';
    const identity = z
      .object({ emailAddress: z.email() })
      .parse(await profile.json());
    if (identity.emailAddress.toLowerCase() !== input.address) return 'account';
    await this.mail.saveGmailMailbox(input, {
      refreshToken: token.data.refresh_token,
    });
    return 'connected';
  }
}

import { afterEach, expect, it, vi } from 'vitest';
import { subscriberContent } from './shared-mail.js';

const id = '00000000-0000-4000-8000-000000000001';
const job = {
  recipient: 'demo@example.org',
  requestKey: `marketing:${id}`,
  body: 'Updates',
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('rechecks subscription at delivery and suppresses queued mail on withdrawal', async () => {
  vi.stubEnv('TATTOO_MAIL_SUBSCRIPTIONS', 'true');
  vi.stubEnv('TATTOO_MAIL_MARKETING', 'true');
  const check = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ allowed: true }))
    .mockResolvedValueOnce(Response.json({ allowed: false }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', check);
  const content = await subscriberContent(job);
  expect(content?.unsubscribeUrl).toContain(`/unsubscribe/${id}`);
  expect(content?.body).toContain(content?.unsubscribeUrl);
  expect(await subscriberContent(job)).toBeUndefined();
  expect(await subscriberContent(job)).toBeUndefined();
  vi.stubEnv('TATTOO_MAIL_MARKETING', 'false');
  expect(await subscriberContent(job)).toBeUndefined();
  expect(check).toHaveBeenCalledTimes(3);
  check.mockResolvedValueOnce(Response.json({ allowed: true }));
  const confirm = await subscriberContent({
    ...job,
    requestKey: `confirm:${id}`,
  });
  expect(confirm?.body).toContain(`/confirm/${id}`);
  expect(confirm?.unsubscribeUrl).toBeUndefined();
});

import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { ContactVerification } from '@guangmo/contracts';
import { outreach, type Database } from '@guangmo/database';
import { z } from 'zod';
import { hasWriteAccess } from './outreach.js';

const { creators } = outreach;
const result = z.object({
  data: z.object({
    email: z.string(),
    status: z.enum([
      'valid',
      'invalid',
      'accept_all',
      'webmail',
      'disposable',
      'unknown',
      'blocked',
    ]),
  }),
});

async function verifyAddress(
  email: string,
): Promise<ContactVerification['status']> {
  const key = process.env.HUNTER_API_KEY?.trim();
  if (!key) return 'unconfigured';
  const url = new URL('https://api.hunter.io/v2/email-verifier');
  url.search = new URLSearchParams({ email, api_key: key }).toString();
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
    if (response.status === 202) return 'pending';
    if (!response.ok) return 'failed';
    const parsed = result.safeParse(await response.json());
    return parsed.success && parsed.data.data.email.toLowerCase() === email
      ? parsed.data.data.status
      : 'failed';
  } catch {
    return 'failed';
  }
}

export async function reconcileContactVerification(db: Database) {
  await db.transaction(async (tx) => {
    const [item] = await tx
      .select({
        id: creators.id,
        product: creators.product,
        engagement: creators.engagement,
        verification: creators.contactVerification,
      })
      .from(creators)
      .where(
        and(
          sql`${creators.contactVerification}->>'status' = 'pending'`,
          isNull(creators.deletedAt),
          sql`(${creators.contactVerification}->>'nextCheckAt')::timestamptz <= now()`,
        ),
      )
      .orderBy(asc(sql`${creators.contactVerification}->>'nextCheckAt'`))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!item?.verification) return;
    const verification = item.verification;
    const attempts = verification.attempts + 1;
    const allowed =
      item.engagement?.contact?.email === verification.email &&
      (await hasWriteAccess(tx, verification.actorId, item.product));
    const outcome = allowed
      ? await verifyAddress(verification.email)
      : 'failed';
    const status = outcome === 'pending' && attempts >= 5 ? 'unknown' : outcome;
    const now = Date.now();
    await tx
      .update(creators)
      .set({
        contactVerification: {
          ...verification,
          attempts,
          status,
          checkedAt: status === 'pending' ? null : new Date(now).toISOString(),
          nextCheckAt:
            status === 'pending' ? new Date(now + 30000).toISOString() : null,
        },
      })
      .where(eq(creators.id, item.id));
  });
}

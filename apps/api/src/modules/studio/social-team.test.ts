import { expect, it, vi } from 'vitest';
import { availableTeam } from './social-team.js';

it('skips occupied slots, retired portals and late authorizations', async () => {
  const teams = ['occupied', 'pending', 'late', 'free'].map((teamId) => ({
    teamId,
  }));
  const accounts = vi.fn(async (teamId: string) => [
    {
      platform: teamId === 'late' ? ('YOUTUBE' as const) : ('TIKTOK' as const),
    },
  ]);
  const result = await availableTeam(
    teams,
    [{ teamId: 'occupied', platform: 'YOUTUBE' }],
    [{ teamId: 'pending' }],
    'YOUTUBE',
    accounts,
  );
  expect(result).toBe('free');
  expect(accounts.mock.calls).toEqual([['late'], ['free']]);
});

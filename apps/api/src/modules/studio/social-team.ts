import type { SocialPlatform } from '@guangmo/contracts';

export async function availableTeam(
  teams: { teamId: string }[],
  rows: { teamId: string | null; platform: SocialPlatform | null }[],
  retired: { teamId: string }[],
  platform: SocialPlatform,
  accounts: (teamId: string) => Promise<{ platform: SocialPlatform }[]>,
) {
  const reserved = new Set(retired.map((item) => item.teamId));
  for (const row of rows) {
    if (row.teamId && row.platform === platform) reserved.add(row.teamId);
  }
  for (const { teamId } of teams) {
    if (reserved.has(teamId)) continue;
    const linked = await accounts(teamId);
    if (!linked.some((account) => account.platform === platform)) return teamId;
  }
  return null;
}

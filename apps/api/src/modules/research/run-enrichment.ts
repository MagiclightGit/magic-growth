import { inArray, sql } from 'drizzle-orm';
import { growth, type Database } from '@guangmo/database';
import {
  detectReportUnverified,
  type ExtractionErrorCategory,
  type ExtractionOutcome,
  type ResearchEvidenceStatus,
  type RunStatus,
} from '@guangmo/contracts';

export async function enrichResearchRuns<
  T extends typeof growth.researchRuns.$inferSelect,
>(db: Database, runs: T[]) {
  if (!runs.length) return [];
  const ids = runs.map((run) => run.id);
  const [extractions, events, candidateCounts] = await Promise.all([
    db
      .select()
      .from(growth.researchExtractions)
      .where(inArray(growth.researchExtractions.runId, ids)),
    db
      .select({
        runId: growth.runEvents.runId,
        data: growth.runEvents.data,
      })
      .from(growth.runEvents)
      .where(inArray(growth.runEvents.runId, ids)),
    db
      .select({
        runId: growth.intelligenceCandidates.runId,
        count: sql<number>`count(*)::int`,
      })
      .from(growth.intelligenceCandidates)
      .where(inArray(growth.intelligenceCandidates.runId, ids))
      .groupBy(growth.intelligenceCandidates.runId),
  ]);

  const extractionByRun = new Map(extractions.map((row) => [row.runId, row]));
  const countByRun = new Map(
    candidateCounts
      .filter((row): row is { runId: string; count: number } => !!row.runId)
      .map((row) => [row.runId, row.count]),
  );

  const validSourceUrlsByRun = new Map<string, Set<string>>();
  const unavailableUrlsByRun = new Map<string, Set<string>>();
  for (const event of events) {
    if (!event.data?.url) continue;
    if (event.data.kind === 'source') {
      const set = validSourceUrlsByRun.get(event.runId) ?? new Set<string>();
      set.add(event.data.url);
      validSourceUrlsByRun.set(event.runId, set);
    } else if (event.data.kind === 'source_unavailable') {
      const set = unavailableUrlsByRun.get(event.runId) ?? new Set<string>();
      set.add(event.data.url);
      unavailableUrlsByRun.set(event.runId, set);
    }
  }

  return runs.map((run) => {
    const extraction = extractionByRun.get(run.id);
    const validSet = validSourceUrlsByRun.get(run.id) ?? new Set<string>();
    const unavailableRaw =
      unavailableUrlsByRun.get(run.id) ?? new Set<string>();
    const unavailableCount = [...unavailableRaw].filter(
      (url) => !validSet.has(url),
    ).length;
    const validSourceCount = validSet.size;
    const candidateCount = countByRun.get(run.id) ?? 0;

    let evidenceStatus: ResearchEvidenceStatus = 'none';
    if (run.status === 'succeeded') {
      if (validSourceCount > 0 && unavailableCount === 0) {
        evidenceStatus = detectReportUnverified(run.result)
          ? 'partial'
          : 'verified';
      } else if (validSourceCount > 0 && unavailableCount > 0) {
        evidenceStatus = 'partial';
      } else if (unavailableCount > 0 || detectReportUnverified(run.result)) {
        evidenceStatus = 'unverified';
      } else {
        evidenceStatus = 'none';
      }
    }

    return {
      ...run,
      extractionStatus: (extraction?.status ?? null) as RunStatus | null,
      extractionOutcome: (extraction?.outcome ??
        null) as ExtractionOutcome | null,
      extractionErrorCategory: (extraction?.errorCategory ??
        null) as ExtractionErrorCategory | null,
      extractionError: extraction?.error ?? null,
      validSourceCount,
      unavailableSourceCount: unavailableCount,
      candidateCount,
      evidenceStatus,
    };
  });
}

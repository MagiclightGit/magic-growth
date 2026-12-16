import { and, desc, eq, or, sql } from 'drizzle-orm';
import { reconcileRemix } from './video-remix.js';
import {
  decryptMagicLightCredentials,
  encryptMagicLightCredentials,
  studio,
  type Database,
} from '@guangmo/database';
import type { StudioCloneResult, StudioSegment } from '@guangmo/contracts';
import {
  MagicLightAuthError,
  getMagicLightCloneTask,
  refreshMagicLightToken,
  runCloneQualityChecks,
} from '@guangmo/agent';

const CONNECTION_ID = 'default';
const TOKEN_REFRESH_BUFFER_MS = 2 * 60_000;

export async function getWorkerMagicLightSession(
  db: Database,
  secret: string,
  forceRefresh = false,
) {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('studio-magiclight-token', 0))`,
    );
    const [row] = await tx
      .select()
      .from(studio.studioMagiclightConnections)
      .where(eq(studio.studioMagiclightConnections.id, CONNECTION_ID))
      .for('update');
    if (!row) return null;

    const creds = decryptMagicLightCredentials(
      row.credentialsEncrypted,
      secret,
    );
    const expiresMs = creds.accessTokenExpiresAt
      ? new Date(creds.accessTokenExpiresAt).getTime()
      : 0;
    if (
      !forceRefresh &&
      creds.accessToken &&
      expiresMs - Date.now() > TOKEN_REFRESH_BUFFER_MS
    ) {
      return {
        baseUrl: row.baseUrl,
        region: row.region,
        cdnHost: row.cdnHost,
        accessToken: creds.accessToken,
      };
    }

    try {
      const refreshed = await refreshMagicLightToken(
        row.baseUrl,
        creds.refreshToken,
      );
      const encrypted = encryptMagicLightCredentials(
        {
          refreshToken: refreshed.refreshToken,
          accessToken: refreshed.accessToken,
          accessTokenExpiresAt: refreshed.expiresAt,
        },
        secret,
      );
      await tx
        .update(studio.studioMagiclightConnections)
        .set({
          credentialsEncrypted: encrypted,
          status: 'connected',
          error: null,
          checkedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(studio.studioMagiclightConnections.id, CONNECTION_ID));
      return {
        baseUrl: row.baseUrl,
        region: row.region,
        cdnHost: row.cdnHost,
        accessToken: refreshed.accessToken,
      };
    } catch (error) {
      await tx
        .update(studio.studioMagiclightConnections)
        .set({
          status: 'failed',
          error:
            error instanceof Error
              ? error.message
              : 'Worker 刷新 MagicLight 授权失败',
          checkedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(studio.studioMagiclightConnections.id, CONNECTION_ID));
      return null;
    }
  });
}

function buildSegments(result: StudioCloneResult | null): {
  script: string;
  segments: StudioSegment[];
} {
  if (!result || !result.shots.length) return { script: '', segments: [] };
  const keys: StudioSegment['key'][] = [
    'opening',
    'fact',
    'explainer',
    'ending',
  ];
  const segments: StudioSegment[] = result.shots.map((shot, idx) => ({
    key:
      idx === 0
        ? 'opening'
        : idx === result.shots.length - 1
          ? 'ending'
          : keys[Math.min(idx, 2)]!,
    label: `镜头 ${shot.index}${shot.shotType ? ` · ${shot.shotType}` : ''}`,
    startSec: shot.startSec,
    endSec: shot.endSec,
    narration: shot.voiceover?.text || shot.description,
    caption:
      shot.onScreenText
        ?.map((item) => item.adapted)
        .filter(Boolean)
        .join(' / ') || shot.description.slice(0, 120),
    visualCue: shot.prompt,
  }));
  const script = result.shots
    .map(
      (shot) =>
        `[${shot.startSec}s-${shot.endSec}s] ${shot.voiceover?.text || shot.description}\nPrompt: ${shot.prompt}`,
    )
    .join('\n\n');
  return { script, segments };
}

export async function reconcileStudioCloneRuns(
  db: Database,
  secret: string | undefined,
) {
  if (!secret || secret.trim().length < 16) return;

  const activeRuns = await db
    .select()
    .from(studio.studioCloneRuns)
    .where(
      or(
        eq(studio.studioCloneRuns.runStatus, 'parsing'),
        eq(studio.studioCloneRuns.generationStatus, 'queued'),
      ),
    )
    .limit(20);
  if (!activeRuns.length) return;

  let session = await getWorkerMagicLightSession(db, secret, false);
  if (!session) return;

  for (const row of activeRuns) {
    if (row.remoteTaskId.startsWith('v2v:')) {
      try {
        await reconcileRemix(db, row, session);
      } catch (error) {
        if (error instanceof MagicLightAuthError) {
          session = await getWorkerMagicLightSession(db, secret, true);
          if (!session) return;
        } else console.error('视频改编任务同步失败', row.id);
      }
      continue;
    }
    let remote;
    try {
      remote = await getMagicLightCloneTask(
        session.baseUrl,
        session.accessToken,
        row.remoteTaskId,
      );
    } catch (error) {
      if (error instanceof MagicLightAuthError) {
        session = await getWorkerMagicLightSession(db, secret, true);
        if (!session) return;
        try {
          remote = await getMagicLightCloneTask(
            session.baseUrl,
            session.accessToken,
            row.remoteTaskId,
          );
        } catch {
          continue;
        }
      } else {
        continue;
      }
    }

    const analysisResult = remote.result ?? row.analysisResult;
    const title =
      analysisResult?.overview.title ||
      row.title ||
      row.productName ||
      '爆款复刻视频';
    let qcReport = row.qcReport;
    let videoId = row.videoId;

    if (remote.generationStatus === 'ready' && remote.outputVideoUrl) {
      qcReport = runCloneQualityChecks({
        outputVideoUrl: remote.outputVideoUrl,
        durationSec:
          remote.generationDurationSec ??
          analysisResult?.overview.durationSec ??
          null,
        analysisResult,
      });

      const providerTaskKey =
        remote.generationTaskId || `clone:${row.remoteTaskId}`;
      const { script, segments } = buildSegments(analysisResult);
      const durationSec =
        remote.generationDurationSec ??
        (analysisResult
          ? Math.round(analysisResult.overview.durationSec)
          : null);

      videoId = await db.transaction(async (tx) => {
        if (row.videoId) {
          const [existingRev] = await tx
            .select({ id: studio.studioVideoRevisions.id })
            .from(studio.studioVideoRevisions)
            .where(
              and(
                eq(studio.studioVideoRevisions.videoId, row.videoId),
                eq(studio.studioVideoRevisions.providerTaskId, providerTaskKey),
              ),
            )
            .limit(1);
          if (existingRev) return row.videoId;

          const [latestRev] = await tx
            .select({
              id: studio.studioVideoRevisions.id,
              version: studio.studioVideoRevisions.version,
            })
            .from(studio.studioVideoRevisions)
            .where(eq(studio.studioVideoRevisions.videoId, row.videoId))
            .orderBy(desc(studio.studioVideoRevisions.version))
            .limit(1);

          const [newRev] = await tx
            .insert(studio.studioVideoRevisions)
            .values({
              videoId: row.videoId,
              parentId: latestRev?.id ?? null,
              version: (latestRev?.version ?? 0) + 1,
              mediaUrl: remote.outputVideoUrl,
              durationSec,
              script,
              segments,
              providerTaskId: providerTaskKey,
              renderStatus: 'ready',
              createdBy: row.createdBy,
            })
            .returning();

          await tx
            .update(studio.studioVideos)
            .set({
              title,
              productionState: 'ready',
              qcReport,
              currentRevisionId: newRev!.id,
              updatedAt: new Date(),
            })
            .where(eq(studio.studioVideos.id, row.videoId));

          return row.videoId;
        }

        const [video] = await tx
          .insert(studio.studioVideos)
          .values({
            product: row.product,
            origin: 'clone',
            angle: 'flash',
            title,
            editorialStatus: 'unprocessed',
            productionState: 'ready',
            selectionReason: `MagicLight 爆款视频复刻（${remote.generationModel || row.generationModel || 'Seedance'} · ${remote.generationRatio || row.generationRatio || '9:16'}）`,
            sources: [
              {
                title: '爆款原视频参考',
                url: row.sourceVideoUrl,
                publisher: 'MagicLight',
                publishedAt: null,
                excerpt: '',
              },
            ],
            qcReport,
          })
          .returning();

        const [rev] = await tx
          .insert(studio.studioVideoRevisions)
          .values({
            videoId: video!.id,
            version: 1,
            mediaUrl: remote.outputVideoUrl,
            durationSec,
            script,
            segments,
            providerTaskId: providerTaskKey,
            renderStatus: 'ready',
            createdBy: row.createdBy,
          })
          .returning();

        await tx
          .update(studio.studioVideos)
          .set({ currentRevisionId: rev!.id })
          .where(eq(studio.studioVideos.id, video!.id));

        return video!.id;
      });
    }

    await db
      .update(studio.studioCloneRuns)
      .set({
        title,
        runStatus: remote.runStatus,
        stage: remote.stage,
        analysisResult,
        productImages: remote.productImages.length
          ? remote.productImages
          : row.productImages,
        errorMessage: remote.errorMessage,
        generationStatus: remote.generationStatus,
        generationTaskId: remote.generationTaskId,
        generationModel: remote.generationModel || row.generationModel,
        generationRatio: remote.generationRatio || row.generationRatio,
        generationResolution:
          remote.generationDefinition || row.generationResolution,
        generationDurationSec:
          remote.generationDurationSec ?? row.generationDurationSec,
        outputVideoUrl: remote.outputVideoUrl,
        generationErrorMessage: remote.generationErrorMessage,
        qcReport,
        videoId,
        updatedAt: new Date(),
      })
      .where(eq(studio.studioCloneRuns.id, row.id));
  }
}

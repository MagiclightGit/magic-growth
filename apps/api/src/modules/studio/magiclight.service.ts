import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import {
  decryptMagicLightCredentials,
  encryptMagicLightCredentials,
  growth,
  studio,
} from '@guangmo/database';
import type {
  MagicLightCloneConfig,
  MagicLightConnectionInput,
  MagicLightConnectionStatus,
  MagicLightRegion,
} from '@guangmo/contracts';
import {
  MagicLightApiError,
  MagicLightAuthError,
  defaultMagicLightCdnHost,
  getMagicLightCloneConfig,
  getMagicLightUserInfo,
  normalizeMagicLightBaseUrl,
  refreshMagicLightToken,
} from '@guangmo/agent';
import { env } from '../../config/env.js';
import { DatabaseService } from '../../platform/database.module.js';

const CONNECTION_ID = 'default';
const TOKEN_REFRESH_BUFFER_MS = 2 * 60_000;

export type MagicLightSession = {
  baseUrl: string;
  region: MagicLightRegion;
  cdnHost: string;
  accessToken: string;
};

@Injectable()
export class MagicLightService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  private secret(): string {
    const value = env.BETTER_AUTH_SECRET?.trim();
    if (!value || value.length < 16) {
      throw new ServiceUnavailableException('缺少 BETTER_AUTH_SECRET 加密密钥');
    }
    return value;
  }

  private async loadRow() {
    const [row] = await this.database.db
      .select()
      .from(studio.studioMagiclightConnections)
      .where(eq(studio.studioMagiclightConnections.id, CONNECTION_ID))
      .limit(1);
    return row ?? null;
  }

  private async ensureAccessToken(
    forceRefresh = false,
  ): Promise<MagicLightSession> {
    const secret = this.secret();
    return this.database.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended('studio-magiclight-token', 0))`,
      );
      const [row] = await tx
        .select()
        .from(studio.studioMagiclightConnections)
        .where(eq(studio.studioMagiclightConnections.id, CONNECTION_ID))
        .for('update');
      if (!row) {
        throw new ConflictException(
          '尚未配置 MagicLight 专属账号，请管理员先完成接入配置',
        );
      }

      const creds = decryptMagicLightCredentials(
        row.credentialsEncrypted,
        secret,
      );
      const expiresMs = creds.accessTokenExpiresAt
        ? new Date(creds.accessTokenExpiresAt).getTime()
        : 0;
      const stillValid =
        !forceRefresh &&
        Boolean(creds.accessToken) &&
        expiresMs - Date.now() > TOKEN_REFRESH_BUFFER_MS;

      if (stillValid && creds.accessToken) {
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
        const message =
          error instanceof Error
            ? error.message
            : '刷新 MagicLight 专属账号授权失败';
        await tx
          .update(studio.studioMagiclightConnections)
          .set({
            status: 'failed',
            error: message,
            checkedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(studio.studioMagiclightConnections.id, CONNECTION_ID));
        throw new ConflictException(message);
      }
    });
  }

  async withSession<T>(
    fn: (session: MagicLightSession) => Promise<T>,
  ): Promise<T> {
    const session = await this.ensureAccessToken(false);
    try {
      return await fn(session);
    } catch (error) {
      if (error instanceof MagicLightAuthError) {
        const refreshed = await this.ensureAccessToken(true);
        try {
          return await fn(refreshed);
        } catch (retryError) {
          throw this.toHttpError(retryError);
        }
      }
      throw this.toHttpError(error);
    }
  }

  private toHttpError(error: unknown): Error {
    if (
      error instanceof ConflictException ||
      error instanceof BadRequestException
    ) {
      return error;
    }
    if (error instanceof MagicLightAuthError) {
      return new ConflictException(error.message);
    }
    if (error instanceof MagicLightApiError) {
      return new BadRequestException(error.message);
    }
    return error instanceof Error
      ? new BadRequestException(error.message)
      : new BadRequestException('调用 MagicLight 接口失败');
  }

  async getStatus(includeConfig = false): Promise<MagicLightConnectionStatus> {
    const row = await this.loadRow();
    if (!row) {
      return {
        configured: false,
        status: 'unconfigured',
        baseUrl: null,
        region: 'en',
        cdnHost: null,
        accountUserId: null,
        accountName: null,
        accountEmail: null,
        isVip: false,
        creditBalance: null,
        error: null,
        checkedAt: null,
        cloneConfig: null,
      };
    }

    let cloneConfig: MagicLightCloneConfig | null = null;
    if (includeConfig && row.status === 'connected') {
      try {
        cloneConfig = await this.withSession((session) =>
          getMagicLightCloneConfig(session.baseUrl, session.accessToken),
        );
      } catch {
        cloneConfig = null;
      }
    }

    const latest = (await this.loadRow()) ?? row;
    return {
      configured: true,
      status: latest.status,
      baseUrl: latest.baseUrl,
      region: latest.region,
      cdnHost: latest.cdnHost,
      accountUserId: latest.accountUserId,
      accountName: latest.accountName,
      accountEmail: latest.accountEmail,
      isVip: latest.isVip,
      creditBalance: latest.creditBalance,
      error: latest.error,
      checkedAt: latest.checkedAt ? latest.checkedAt.toISOString() : null,
      cloneConfig,
    };
  }

  async configure(
    input: MagicLightConnectionInput,
    actorId: string,
  ): Promise<MagicLightConnectionStatus> {
    const secret = this.secret();
    const baseUrl = normalizeMagicLightBaseUrl(input.baseUrl);
    const region = input.region;
    const cdnHost = (input.cdnHost || defaultMagicLightCdnHost(region)).replace(
      /\/+$/,
      '',
    );

    let bundle: Awaited<ReturnType<typeof refreshMagicLightToken>>;
    let userInfo: Awaited<ReturnType<typeof getMagicLightUserInfo>>;
    let cloneConfig: MagicLightCloneConfig | null;
    try {
      bundle = await refreshMagicLightToken(baseUrl, input.refreshToken);
      userInfo = await getMagicLightUserInfo(baseUrl, bundle.accessToken);
      cloneConfig = await getMagicLightCloneConfig(
        baseUrl,
        bundle.accessToken,
      ).catch(() => null);
    } catch (error) {
      throw this.toHttpError(error);
    }

    const encrypted = encryptMagicLightCredentials(
      {
        refreshToken: bundle.refreshToken,
        accessToken: bundle.accessToken,
        accessTokenExpiresAt: bundle.expiresAt,
      },
      secret,
    );

    const now = new Date();
    await this.database.db.transaction(async (tx) => {
      await tx
        .insert(studio.studioMagiclightConnections)
        .values({
          id: CONNECTION_ID,
          baseUrl,
          region,
          cdnHost,
          credentialsEncrypted: encrypted,
          accountUserId: userInfo.userId,
          accountName: userInfo.name,
          accountEmail: userInfo.email,
          isVip: userInfo.isVip,
          creditBalance: userInfo.creditBalance,
          status: 'connected',
          error: null,
          checkedAt: now,
          updatedBy: actorId,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: studio.studioMagiclightConnections.id,
          set: {
            baseUrl,
            region,
            cdnHost,
            credentialsEncrypted: encrypted,
            accountUserId: userInfo.userId,
            accountName: userInfo.name,
            accountEmail: userInfo.email,
            isVip: userInfo.isVip,
            creditBalance: userInfo.creditBalance,
            status: 'connected',
            error: null,
            checkedAt: now,
            updatedBy: actorId,
            updatedAt: now,
          },
        });
      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: CONNECTION_ID,
        action: 'studio.magiclight.configured',
        details: {
          baseUrl,
          region,
          accountUserId: userInfo.userId,
          accountName: userInfo.name,
          isVip: userInfo.isVip,
        },
      });
    });

    return {
      configured: true,
      status: 'connected',
      baseUrl,
      region,
      cdnHost,
      accountUserId: userInfo.userId,
      accountName: userInfo.name,
      accountEmail: userInfo.email,
      isVip: userInfo.isVip,
      creditBalance: userInfo.creditBalance,
      error: null,
      checkedAt: now.toISOString(),
      cloneConfig,
    };
  }

  async testConnection(): Promise<MagicLightConnectionStatus> {
    const row = await this.loadRow();
    if (!row) {
      throw new ConflictException('尚未配置 MagicLight 专属账号');
    }
    try {
      const { userInfo, cloneConfig } = await this.withSession(
        async (session) => {
          const [info, config] = await Promise.all([
            getMagicLightUserInfo(session.baseUrl, session.accessToken),
            getMagicLightCloneConfig(
              session.baseUrl,
              session.accessToken,
            ).catch(() => null),
          ]);
          return { userInfo: info, cloneConfig: config };
        },
      );
      const now = new Date();
      await this.database.db
        .update(studio.studioMagiclightConnections)
        .set({
          accountUserId: userInfo.userId,
          accountName: userInfo.name,
          accountEmail: userInfo.email,
          isVip: userInfo.isVip,
          creditBalance: userInfo.creditBalance,
          status: 'connected',
          error: null,
          checkedAt: now,
          updatedAt: now,
        })
        .where(eq(studio.studioMagiclightConnections.id, CONNECTION_ID));
      return {
        configured: true,
        status: 'connected',
        baseUrl: row.baseUrl,
        region: row.region,
        cdnHost: row.cdnHost,
        accountUserId: userInfo.userId,
        accountName: userInfo.name,
        accountEmail: userInfo.email,
        isVip: userInfo.isVip,
        creditBalance: userInfo.creditBalance,
        error: null,
        checkedAt: now.toISOString(),
        cloneConfig,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : '连接 MagicLight 失败';
      await this.database.db
        .update(studio.studioMagiclightConnections)
        .set({
          status: 'failed',
          error: message,
          checkedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(studio.studioMagiclightConnections.id, CONNECTION_ID));
      throw this.toHttpError(error);
    }
  }

  async disconnect(actorId: string) {
    await this.database.db.transaction(async (tx) => {
      await tx
        .delete(studio.studioMagiclightConnections)
        .where(eq(studio.studioMagiclightConnections.id, CONNECTION_ID));
      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: CONNECTION_ID,
        action: 'studio.magiclight.disconnected',
        details: {},
      });
    });
    return { disconnected: true };
  }
}

import type { Response } from 'express';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { desc, eq, inArray, lt } from 'drizzle-orm';
import { z } from 'zod';
import { feedback, growth } from '@guangmo/database';
import {
  FEEDBACK_ALLOWED_MIME,
  FEEDBACK_MAX_IMAGE_BYTES,
  FEEDBACK_MAX_TOTAL_BYTES,
  feedbackInput,
  type FeedbackPage,
} from '@guangmo/contracts';
import { Roles, type AuthRequest } from '../auth/auth.guard.js';
import { DatabaseService } from '../../platform/database.module.js';
import { parse } from '../../platform/validation.js';
import { env } from '../../config/env.js';

function decodeImageBytes(dataBase64: string) {
  const cleaned = dataBase64
    .replace(/^data:image\/[a-z+]+;base64,/i, '')
    .trim();
  const buffer = Buffer.from(cleaned, 'base64');
  if (!buffer.length) throw new BadRequestException('截图数据无效');
  if (buffer.length > FEEDBACK_MAX_IMAGE_BYTES) {
    throw new BadRequestException('单张截图不能超过 2MB');
  }
  return { buffer, cleaned };
}

@Controller('feedback')
class FeedbackController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  @Post()
  async submit(@Body() body: unknown, @Req() req: AuthRequest) {
    const origin = req.headers.origin;
    if (origin && origin !== env.WEB_ORIGIN) {
      throw new ForbiddenException('禁止跨源提交体验反馈');
    }
    const input = parse(feedbackInput, body);
    const decodedImages = input.images.map((img) => {
      const { buffer, cleaned } = decodeImageBytes(img.dataBase64);
      return {
        mimeType: img.mimeType,
        sizeBytes: buffer.length,
        dataBase64: cleaned,
      };
    });
    const totalBytes = decodedImages.reduce(
      (sum, img) => sum + img.sizeBytes,
      0,
    );
    if (totalBytes > FEEDBACK_MAX_TOTAL_BYTES) {
      throw new BadRequestException('截图总大小不能超过 7MB');
    }

    return this.database.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(feedback.workspaceFeedback)
        .values({
          userId: req.member.id,
          authorName: req.member.name,
          authorEmail: req.member.email,
          page: input.page,
          text: input.text,
        })
        .returning();

      const insertedImages = decodedImages.length
        ? await tx
            .insert(feedback.workspaceFeedbackImages)
            .values(
              decodedImages.map((img) => ({
                feedbackId: created!.id,
                ...img,
              })),
            )
            .returning({
              id: feedback.workspaceFeedbackImages.id,
              mimeType: feedback.workspaceFeedbackImages.mimeType,
              sizeBytes: feedback.workspaceFeedbackImages.sizeBytes,
            })
        : [];

      await tx.insert(growth.auditLog).values({
        actorId: req.member.id,
        objectId: created!.id,
        action: 'feedback.submitted',
        details: { page: input.page, imageCount: insertedImages.length },
      });

      return {
        id: created!.id,
        userId: created!.userId,
        authorName: created!.authorName,
        authorEmail: created!.authorEmail,
        page: created!.page,
        text: created!.text,
        images: insertedImages,
        createdAt: created!.createdAt.toISOString(),
      };
    });
  }

  @Get()
  @Roles('admin')
  async list(
    @Query('cursor') cursor?: string,
    @Query('limit') limitRaw?: string,
  ): Promise<FeedbackPage> {
    const limit = Math.min(
      100,
      Math.max(1, parse(z.coerce.number().int().optional(), limitRaw) ?? 30),
    );
    const cursorDate = cursor ? new Date(cursor) : null;
    if (cursor && (!cursorDate || Number.isNaN(cursorDate.getTime()))) {
      throw new BadRequestException('分页游标格式无效');
    }
    const rows = await this.database.db
      .select()
      .from(feedback.workspaceFeedback)
      .where(
        cursorDate
          ? lt(feedback.workspaceFeedback.createdAt, cursorDate)
          : undefined,
      )
      .orderBy(desc(feedback.workspaceFeedback.createdAt))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const ids = pageRows.map((r) => r.id);
    const images = ids.length
      ? await this.database.db
          .select({
            id: feedback.workspaceFeedbackImages.id,
            feedbackId: feedback.workspaceFeedbackImages.feedbackId,
            mimeType: feedback.workspaceFeedbackImages.mimeType,
            sizeBytes: feedback.workspaceFeedbackImages.sizeBytes,
          })
          .from(feedback.workspaceFeedbackImages)
          .where(inArray(feedback.workspaceFeedbackImages.feedbackId, ids))
      : [];

    return {
      items: pageRows.map((row) => ({
        id: row.id,
        userId: row.userId,
        authorName: row.authorName,
        authorEmail: row.authorEmail,
        page: row.page,
        text: row.text,
        images: images
          .filter((img) => img.feedbackId === row.id)
          .map(({ id, mimeType, sizeBytes }) => ({ id, mimeType, sizeBytes })),
        createdAt: row.createdAt.toISOString(),
      })),
      nextCursor: hasMore
        ? pageRows[pageRows.length - 1]!.createdAt.toISOString()
        : null,
    };
  }

  @Get('images/:id')
  @Roles('admin')
  async image(@Param('id') id: string, @Res() res: Response) {
    const imageId = parse(z.uuid(), id);
    const [row] = await this.database.db
      .select()
      .from(feedback.workspaceFeedbackImages)
      .where(eq(feedback.workspaceFeedbackImages.id, imageId));
    if (!row) throw new NotFoundException('截图不存在');
    if (
      !FEEDBACK_ALLOWED_MIME.includes(
        row.mimeType as (typeof FEEDBACK_ALLOWED_MIME)[number],
      )
    ) {
      throw new BadRequestException('不支持的截图格式');
    }
    const bytes = Buffer.from(row.dataBase64, 'base64');
    res.setHeader('Content-Type', row.mimeType);
    res.setHeader('Content-Length', String(bytes.length));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(bytes);
  }
}

@Module({ controllers: [FeedbackController] })
export class FeedbackModule {}

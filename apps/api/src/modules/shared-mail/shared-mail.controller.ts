import { timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
  type ExecutionContext,
} from '@nestjs/common';
import {
  mailFeed,
  mailStatus,
  queueTestMail,
  tattooTenant,
  testRecipients,
} from '@guangmo/database';
import { z } from 'zod';
import { DatabaseService } from '../../platform/database.module.js';
import { Public } from '../auth/auth.guard.js';

class MailGuard {
  canActivate(context: ExecutionContext) {
    const configured = process.env.TATTOO_MAIL_SERVICE_TOKEN;
    if (!configured || configured.length < 32)
      throw new ServiceUnavailableException();
    const http = context.switchToHttp();
    const actual = Buffer.from(
      http.getRequest<{ headers: { authorization?: string } }>().headers
        .authorization ?? '',
    );
    const expected = Buffer.from(`Bearer ${configured}`);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      throw new UnauthorizedException();
    http
      .getResponse<{ setHeader(name: string, value: string): void }>()
      .setHeader('Cache-Control', 'no-store');
    return true;
  }
}

const testMail = z.strictObject({
  mailbox: z.literal('tattoo'),
  purpose: z.literal('test'),
  to: z.email().max(254).toLowerCase(),
  subject: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\r\n\0]+$/),
  text: z
    .string()
    .trim()
    .min(1)
    .max(10000)
    .regex(/^[^\0]+$/),
});

@Public()
@UseGuards(MailGuard)
@Controller('internal/mail/v1')
export class SharedMailController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  @Post('messages')
  @HttpCode(202)
  async create(
    @Body() input: unknown,
    @Headers('idempotency-key') key?: string,
  ) {
    const parsed = testMail.safeParse(input);
    if (!parsed.success || !key || !/^[a-zA-Z0-9:_-]{1,128}$/.test(key))
      throw new BadRequestException();
    const mailbox = z
      .email()
      .toLowerCase()
      .safeParse(process.env.TATTOO_MAIL_ADDRESS);
    if (!mailbox.success) throw new ServiceUnavailableException();
    const { to, subject, text } = parsed.data;
    if (!testRecipients().includes(to)) throw new ForbiddenException();
    const row = await queueTestMail(this.database.db, {
      tenant: tattooTenant,
      requestKey: key,
      mailbox: mailbox.data,
      recipient: to,
      subject,
      body: text,
    });
    if (!row) throw new ConflictException();
    return row;
  }

  @Get('messages/:id')
  async status(@Param('id', ParseUUIDPipe) id: string) {
    const row = await mailStatus(this.database.db, tattooTenant, id);
    if (!row) throw new NotFoundException();
    return row;
  }

  @Post('messages/:id/cancel')
  @HttpCode(200)
  async cancel(@Param('id', ParseUUIDPipe) id: string) {
    const row = await mailStatus(this.database.db, tattooTenant, id, true);
    if (!row) throw new NotFoundException();
    if (row.status !== 'cancelled') throw new ConflictException(row);
    return row;
  }

  @Get('events')
  events(@Query('after') cursor = '0') {
    if (!/^\d+$/.test(cursor) || !Number.isSafeInteger(Number(cursor)))
      throw new BadRequestException();
    return mailFeed(this.database.db, tattooTenant, Number(cursor));
  }
}

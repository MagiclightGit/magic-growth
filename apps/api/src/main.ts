import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import express from 'express';
import helmet from 'helmet';
import { toNodeHandler } from 'better-auth/node';
import { AppModule } from './app.module.js';
import { AuthService } from './modules/auth/auth.service.js';
import { env } from './config/env.js';
const app = await NestFactory.create(AppModule, { bodyParser: false });
app.use(helmet());
app.enableCors({ origin: env.WEB_ORIGIN, credentials: true });
app.use('/api/auth', toNodeHandler(app.get(AuthService).auth));
app.use('/api/feedback', express.json({ limit: '11mb' }));
app.use(
  '/api/outreach/:product/inbox/:id/reply',
  express.json({ limit: '15mb' }),
);
app.use(
  ['/api/studio/magiclight/upload', '/api/studio/videos/upload'],
  express.raw({
    type: [
      'video/mp4',
      'video/quicktime',
      'video/webm',
      'image/png',
      'image/jpeg',
      'image/webp',
      'application/octet-stream',
    ],
    limit: '60mb',
  }),
);
app.use(
  '/api/studio/webhooks/video-provider',
  express.json({
    limit: '256kb',
    verify: (req, _res, buf) => {
      (req as { rawBody?: string }).rawBody = buf.toString('utf8');
    },
  }),
);
app.use(express.json({ limit: '128kb' }));
app.setGlobalPrefix('api');
app.enableShutdownHooks();
await app.listen(env.API_PORT, env.API_HOST);

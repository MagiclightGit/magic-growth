import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import { Subject } from 'rxjs';
import { DatabaseService } from '../../platform/database.module.js';

@Injectable()
export class MessageEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MessageEventsService.name);
  private readonly shutdown = new AbortController();
  private readonly changes = new Subject<string | null>();
  readonly events = this.changes.asObservable();
  private listening?: Promise<void>;

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  onModuleInit() {
    this.listening = this.listen();
  }

  async onModuleDestroy() {
    this.shutdown.abort();
    this.changes.complete();
    await this.listening;
  }

  private async listen() {
    const { signal } = this.shutdown;
    while (!signal.aborted) {
      try {
        const connection = await this.database.connect();
        try {
          if (signal.aborted) return;
          connection.on('notification', ({ channel, payload }) => {
            if (channel === 'outreach_message_change' && payload)
              this.changes.next(payload);
          });
          await new Promise<void>((resolve) => {
            const disconnected = () => {
              signal.removeEventListener('abort', disconnected);
              resolve();
            };
            signal.addEventListener('abort', disconnected, { once: true });
            connection.once('error', disconnected);
            connection.once('end', disconnected);
            void connection.query('LISTEN outreach_message_change').then(() => {
              if (!signal.aborted) this.changes.next(null);
            }, disconnected);
          }).finally(() => {
            connection.removeAllListeners('notification');
          });
        } finally {
          connection.release(true);
        }
      } catch {
        if (!signal.aborted)
          this.logger.warn('Outreach notification listener disconnected');
      }
      await delay(1000, undefined, { signal }).catch(() => undefined);
    }
  }
}

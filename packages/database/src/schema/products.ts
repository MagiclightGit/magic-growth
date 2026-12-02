import {
  pgTable,
  text,
  timestamp,
  boolean,
  jsonb,
  primaryKey,
  index,
} from 'drizzle-orm/pg-core';
import { user } from './auth.js';
export const products = pgTable('products', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  researchSubject: text('research_subject').notNull().default(''),
  targetUsers: text('target_users').notNull().default(''),
  primaryMarkets: text('primary_markets').notNull().default(''),
  exampleQuestions: jsonb('example_questions')
    .$type<string[]>()
    .notNull()
    .default([]),
  competitorFocusExample: text('competitor_focus_example')
    .notNull()
    .default(''),
  archived: boolean('archived').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const productMembers = pgTable(
  'product_members',
  {
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.userId] }),
    index('product_member_user_idx').on(t.userId),
  ],
);

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  inbound,
  inboundCardAction,
  openWorkflow,
  recordEvent,
  processInbox,
} from './workflow.mjs';
import {
  buildDeployedCard,
  buildDraftCard,
  buildReviewCard,
} from './cards.mjs';
import {
  canAutoMerge,
  prNotification,
  runDevelopment,
} from './development.mjs';
import {
  buildDraftPrompt,
  draftOutputSchema,
  taskDescription,
} from './runner.mjs';

test('auto-merge requires approval of the current head and a successful CI verify job', () => {
  const verify = {
    workflowName: 'CI',
    name: 'verify',
    status: 'COMPLETED',
    conclusion: 'SUCCESS',
  };
  const pr = {
    state: 'OPEN',
    isDraft: false,
    isCrossRepository: false,
    baseRefName: 'main',
    headRefName: 'feat/feishu-example',
    headRefOid: 'approved',
    mergeStateStatus: 'CLEAN',
    statusCheckRollup: [verify],
  };
  assert.equal(canAutoMerge(pr, 'approved', pr.headRefName), true);
  assert.equal(canAutoMerge(pr, undefined, pr.headRefName), false);
  for (const change of [
    { headRefOid: 'new-commit' },
    { headRefName: 'other-branch' },
    { baseRefName: 'other-base' },
    { state: 'CLOSED' },
    { isDraft: true },
    { isCrossRepository: true },
    { mergeStateStatus: 'BLOCKED' },
    { reviewDecision: 'CHANGES_REQUESTED' },
    { statusCheckRollup: [] },
    { statusCheckRollup: [{ ...verify, workflowName: 'Other workflow' }] },
    {
      statusCheckRollup: [
        { ...verify, status: 'IN_PROGRESS', conclusion: null },
      ],
    },
    { statusCheckRollup: [verify, { ...verify, conclusion: 'FAILURE' }] },
  ])
    assert.equal(
      canAutoMerge({ ...pr, ...change }, 'approved', pr.headRefName),
      false,
    );
});

test('notifies the thread only for an open CI failure or a final PR state', () => {
  assert.equal(prNotification({ state: 'OPEN' }, 'CI 待完成'), null);
  assert.equal(prNotification({ state: 'OPEN' }, 'CI 已通过'), null);
  assert.equal(prNotification({ state: 'OPEN' }, 'CI 未通过').key, 'ci-failed');
  assert.equal(prNotification({ state: 'MERGED' }, 'CI 已通过').key, 'merged');
  assert.equal(prNotification({ state: 'CLOSED' }, 'CI 待完成').key, 'closed');
});

test('converts repository references into task description text and preserves Feishu links', () => {
  assert.equal(
    taskDescription(
      '[README.md](/Users/local/project/README.md:49) [CI](.github/workflows/ci.yml) [PRD](https://example.feishu.cn/docx/abc)',
    ),
    'README.md CI [PRD](https://example.feishu.cn/docx/abc)',
  );
});

test('draft prompt and schema separate Feishu summary from full engineering spec', async () => {
  assert.deepEqual(draftOutputSchema.required, [
    'title',
    'summary',
    'spec',
    'needsDecision',
  ]);
  const prompt = buildDraftPrompt('{"request":"#需求 示例"}');
  assert.match(prompt, /summary/);
  assert.match(prompt, /spec/);
  assert.match(prompt, /#需求 示例/);

  const db = openWorkflow(':memory:');
  const replies = [];
  const services = {
    async draft() {
      return {
        title: '红人自动发现',
        summary: '## 目前进度\n- 发信已通，自动找红人还没做。',
        spec: '## 完整开发规格\n依据 apps/api/src/app.module.ts，含 409 冲突和权限隔离。',
        needsDecision: true,
      };
    },
    async reply(_id, text) {
      replies.push(text);
      return 'om_summary_reply';
    },
  };
  try {
    recordEvent(db, inbound(event, config));
    assert.deepEqual(await processInbox(db, config, services), []);
    assert.equal(replies.length, 1);
    assert.match(replies[0], /发信已通，自动找红人还没做/);
    assert.doesNotMatch(replies[0], /apps\/api\/src\/app\.module\.ts/);
    const saved = JSON.parse(
      db.prepare('SELECT draft FROM requests').get().draft,
    );
    assert.match(saved.spec, /apps\/api\/src\/app\.module\.ts/);
  } finally {
    db.close();
  }
});

test('rejects invalid summary in draft validation', async () => {
  const db = openWorkflow(':memory:');
  const services = {
    async draft() {
      return {
        title: '标题',
        summary: '   ',
        spec: '完整开发规格',
        needsDecision: false,
      };
    },
    async reply() {
      return 'om_reply';
    },
  };
  try {
    recordEvent(db, inbound(event, config));
    const errors = await processInbox(db, config, services);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /需求草案结构无效/);
  } finally {
    db.close();
  }
});

test('interactive cards follow Card 2.0 schema and callback actions drive approval, merge, and revision', async () => {
  const draftCard = buildDraftCard({
    id: 'abcdef012345',
    revision: '1234567890ab',
    title: '红人自动发现',
    summary: '## 本轮要做什么\n- 自动找红人',
    needsDecision: false,
  });
  assert.equal(draftCard.schema, '2.0');
  assert.equal(draftCard.header.template, 'blue');

  const reviewCard = buildReviewCard({
    id: 'abcdef012345',
    title: '红人自动发现',
    head: 'a'.repeat(40),
    prUrl: 'https://github.com/MagiclightGit/magic-growth/pull/99',
  });
  assert.equal(reviewCard.schema, '2.0');
  assert.ok(reviewCard.body.elements.some((el) => el.tag === 'form'));

  const deployedCard = buildDeployedCard({
    id: 'abcdef012345',
    title: '红人自动发现',
    release: '1234567',
    siteUrl: 'https://guangmo.example.test',
    prUrl: 'https://github.com/MagiclightGit/magic-growth/pull/99',
  });
  assert.equal(deployedCard.schema, '2.0');

  const db = openWorkflow(':memory:');
  const acks = [];
  const cardReplies = [];
  const cardUpdates = [];
  const replies = [];
  const services = {
    async ack(_ev, id) {
      acks.push(id);
    },
    async draft() {
      return {
        title: '红人自动发现',
        summary: '## 本轮要做什么\n- 按关键词发现红人',
        spec: '完整技术规格',
        needsDecision: false,
      };
    },
    async replyCard(_msgId, card) {
      cardReplies.push(card);
      return 'om_draft_card';
    },
    async updateCard(token, card) {
      cardUpdates.push({ token, card });
    },
    async task() {
      return { guid: 'task-1', url: 'https://example.test/task/1' };
    },
    async reply(_msgId, text) {
      replies.push(text);
      return 'om_text_reply';
    },
  };
  try {
    recordEvent(db, inbound(event, config));
    assert.deepEqual(await processInbox(db, config, services), []);
    assert.equal(acks.length, 1);
    assert.equal(cardReplies.length, 1);
    const { id, revision } = db
      .prepare('SELECT id, revision FROM requests')
      .get();

    // Non-approver click is ignored
    const outsiderClick = inboundCardAction(
      {
        type: 'card.action.trigger',
        event_id: 'evt_outsider',
        chat_id: event.chat_id,
        operator_id: 'ou_author',
        message_id: 'om_draft_card',
        token: 'tok_outsider',
        action_tag: 'button',
        action_value: JSON.stringify({
          action: 'approve_request',
          id,
          revision,
        }),
      },
      config,
    );
    assert.ok(outsiderClick);
    recordEvent(db, outsiderClick);
    assert.deepEqual(await processInbox(db, config, services), []);
    assert.equal(
      db.prepare('SELECT COUNT(*) AS c FROM development_jobs').get().c,
      0,
    );

    // Approver clicks "确认开工"
    const approveClick = inboundCardAction(
      {
        type: 'card.action.trigger',
        event_id: 'evt_approve',
        chat_id: event.chat_id,
        operator_id: 'ou_approver',
        message_id: 'om_draft_card',
        token: 'tok_approve',
        action_tag: 'button',
        action_value: JSON.stringify({
          action: 'approve_request',
          id,
          revision,
        }),
      },
      config,
    );
    recordEvent(db, approveClick);
    assert.deepEqual(await processInbox(db, config, services), []);
    assert.equal(
      db.prepare('SELECT COUNT(*) AS c FROM development_jobs').get().c,
      1,
    );
    assert.equal(cardUpdates.length, 1);
    assert.equal(cardUpdates[0].card.header.template, 'green');

    // Simulate published PR with review card, then inline form "打回修改"
    const head = 'c'.repeat(40);
    db.prepare(
      `UPDATE development_jobs
       SET status = 'published', pr_url = ?, review_card_id = ?, report = ?
       WHERE request_id = ?`,
    ).run(
      'https://github.com/MagiclightGit/magic-growth/pull/10',
      'om_review_card',
      JSON.stringify({ reviewHead: head, autoReview: true }),
      id,
    );

    const reviseSubmit = inboundCardAction(
      {
        type: 'card.action.trigger',
        event_id: 'evt_revise',
        chat_id: event.chat_id,
        operator_id: 'ou_approver',
        message_id: 'om_review_card',
        token: 'tok_revise',
        action_tag: 'button',
        form_value: JSON.stringify({ feedback: '把按钮文案改成保存' }),
      },
      config,
    );
    assert.equal(reviseSubmit?.cardAction.action, 'request_revision');
    recordEvent(db, reviseSubmit);
    assert.deepEqual(await processInbox(db, config, services), []);
    const revisedJob = db
      .prepare(
        'SELECT status, feedback FROM development_jobs WHERE request_id = ?',
      )
      .get(id);
    assert.equal(revisedJob.status, 'revise');
    assert.equal(revisedJob.feedback, '把按钮文案改成保存');
    assert.equal(cardUpdates.length, 2);
    assert.equal(cardUpdates[1].card.header.template, 'orange');

    // runDevelopment claims revise job and returns published status clearing feedback
    const ran = await runDevelopment(db, async (job) => {
      assert.equal(job.feedback, '把按钮文案改成保存');
      return {
        nextStatus: 'published',
        report: { reviewHead: 'd'.repeat(40), autoReview: true },
      };
    });
    assert.equal(ran, true);
    const afterRevise = db
      .prepare(
        'SELECT status, feedback FROM development_jobs WHERE request_id = ?',
      )
      .get(id);
    assert.equal(afterRevise.status, 'published');
    assert.equal(afterRevise.feedback, null);

    // Text-based thread revision also queues revise
    const textRevise = inbound(
      {
        ...event,
        message_id: 'om_text_revise',
        sender_id: 'ou_approver',
        content: '@_user_1 修改：标题字体再小一号',
      },
      config,
    );
    assert.equal(textRevise?.revise?.feedback, '标题字体再小一号');
    recordEvent(db, textRevise);
    assert.deepEqual(await processInbox(db, config, services), []);
    assert.equal(
      db
        .prepare('SELECT status FROM development_jobs WHERE request_id = ?')
        .get(id).status,
      'revise',
    );
  } finally {
    db.close();
  }
});

const config = {
  chats: new Set(['oc_allowed', 'oc_other']),
  approvers: new Set(['ou_approver']),
  bot: 'ou_bot',
  develop: true,
};
const event = {
  type: 'im.message.receive_v1',
  chat_type: 'group',
  sender_type: 'user',
  message_type: 'text',
  chat_id: 'oc_allowed',
  sender_id: 'ou_author',
  message_id: 'om_origin',
  root_id: 'om_topic',
  thread_id: 'omt_topic',
  mentions: [{ id: 'ou_bot', key: '@_user_1' }],
  content: '@_user_1 #需求 示例',
};
const draft = { title: '标题', spec: '验收标准', needsDecision: false };

test('accepts a rendered Feishu reply mentioning the application and keeps its parent', () => {
  const reply = inbound(
    {
      ...event,
      content: "<p>@chenhao's Feishu CLI #需求</p>",
      mentions: [
        { id: 'cli_bot', key: '@_user_1', name: "chenhao's Feishu CLI" },
      ],
      root_id: null,
      reply_to: 'om_shared_prd',
    },
    { ...config, app: 'cli_bot' },
  );
  assert.equal(reply?.content, '#需求');
  assert.equal(reply?.parent, 'om_shared_prd');
});

test('rejects foreign groups, private chats, bots and mentions of other users', () => {
  for (const change of [
    { chat_id: 'oc_unknown' },
    { chat_type: 'p2p' },
    { sender_type: 'bot' },
    { mentions: [{ id: 'ou_other' }] },
    { content: '随意聊天' },
  ]) {
    assert.equal(inbound({ ...event, ...change }, config), null);
  }
  assert.equal(inbound(event, config)?.content, '#需求 示例');
});

test('persists approval, rejects other users and threads, retries reply without creating a second task', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'magic-growth-feishu-test-'));
  const file = join(dir, 'inbox.sqlite');
  let db = openWorkflow(file);
  let attempts = 0;
  let tasks = 0;
  let drafts = 0;
  const services = {
    async draft() {
      drafts++;
      return draft;
    },
    async task() {
      tasks++;
      return { guid: 'fixture', url: 'https://example.test/task' };
    },
    async reply(_id, text) {
      if (!text.includes('已确认并创建')) return 'om_draft';
      if (++attempts === 1) throw new Error('上游暂时失败');
      return 'om_task';
    },
  };
  try {
    const request = inbound(event, config);
    assert.equal(recordEvent(db, request), true);
    assert.equal(recordEvent(db, request), false);
    assert.deepEqual(await processInbox(db, config, services), []);
    const { id, revision } = db
      .prepare('SELECT id, revision FROM requests')
      .get();
    const confirm = {
      ...event,
      sender_id: 'ou_approver',
      content: `@_user_1 确认需求 ${id} ${revision}`,
    };
    for (const [message_id, change] of [
      ['om_wrong_sender', { sender_id: 'ou_author' }],
      ['om_wrong_chat', { chat_id: 'oc_other' }],
      ['om_wrong_root', { root_id: 'om_other', thread_id: 'omt_other' }],
      ['om_wrong_version', { content: `@_user_1 确认需求 ${id} 000000000000` }],
    ])
      recordEvent(db, inbound({ ...confirm, message_id, ...change }, config));
    assert.deepEqual(await processInbox(db, config, services), []);
    assert.equal(tasks, 0);
    recordEvent(
      db,
      inbound(
        { ...confirm, message_id: 'om_approved', root_id: undefined },
        config,
      ),
    );
    assert.equal((await processInbox(db, config, services)).length, 1);
    db.close();
    db = openWorkflow(file);
    assert.deepEqual(await processInbox(db, config, services), []);
    assert.equal(drafts, 1);
    assert.equal(tasks, 1);
    assert.equal(
      db.prepare('SELECT COUNT(*) AS count FROM development_jobs').get().count,
      1,
    );
    assert.equal(attempts, 2);
    assert.equal(
      db.prepare('SELECT task_reply_id FROM requests').get().task_reply_id,
      'om_task',
    );
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('development queue claims once and persists failures and completed checks', async () => {
  const db = openWorkflow(':memory:');
  try {
    db.exec(
      "INSERT INTO requests (id, origin, draft, revision) VALUES ('a', '{}', '{}', 'a'), ('b', '{}', '{}', 'b')",
    );
    db.exec("INSERT INTO development_jobs (request_id) VALUES ('a'), ('b')");
    await runDevelopment(db, async (job) => {
      assert.equal(job.request_id, 'a');
      assert.equal(await runDevelopment(db, assert.fail), false);
      throw new Error('check failed');
    });
    assert.equal(
      db
        .prepare("SELECT error FROM development_jobs WHERE request_id='a'")
        .get().error,
      'check failed',
    );
    await runDevelopment(db, async ({ request_id }) => {
      assert.equal(request_id, 'b');
      return { gates: ['test'] };
    });
    assert.equal(
      db
        .prepare("SELECT status FROM development_jobs WHERE request_id='b'")
        .get().status,
      'review',
    );
  } finally {
    db.close();
  }
});

test('Feishu merge authorization binds an approved thread to its verified commit', async () => {
  const db = openWorkflow(':memory:');
  const id = 'f31e29dc0125';
  const head = 'a'.repeat(40);
  const config = {
    chats: new Set([event.chat_id]),
    bot: 'ou_bot',
    approvers: new Set(['ou_approver']),
  };
  const services = { reply: async () => 'om_reply' };
  try {
    db.prepare(
      'INSERT INTO requests (id, origin, draft, revision, reply_id, approved_by) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(
      id,
      JSON.stringify({
        id: 'om_request',
        root: 'om_request',
        chat: event.chat_id,
        thread: 'omt_review',
      }),
      '{"needsDecision":false}',
      'revision',
      'om_draft',
      'ou_approver',
    );
    db.prepare(
      "INSERT INTO development_jobs (request_id, status, report) VALUES (?, 'published', ?)",
    ).run(id, JSON.stringify({ reviewHead: head }));
    const approvedHead = () =>
      db
        .prepare(
          "SELECT json_extract(report, '$.autoMergeHead') AS head FROM development_jobs",
        )
        .get().head;
    for (const [message_id, changes] of [
      ['om_outsider', { sender_id: 'ou_author' }],
      ['om_other_thread', { thread_id: 'omt_other' }],
      [
        'om_stale_head',
        { content: `@_user_1 确认合入 ${id} ${'b'.repeat(40)}` },
      ],
      ['om_reviewed_head', {}],
    ]) {
      const message = inbound(
        {
          ...event,
          message_id,
          root_id: 'om_request_reply',
          thread_id: 'omt_review',
          sender_id: 'ou_approver',
          content: `@_user_1 确认合入 ${id} ${head}`,
          ...changes,
        },
        config,
      );
      assert.ok(message);
      recordEvent(db, message);
      assert.deepEqual(await processInbox(db, config, services), []);
      assert.equal(
        approvedHead(),
        message_id === 'om_reviewed_head' ? head : null,
      );
    }
  } finally {
    db.close();
  }
});

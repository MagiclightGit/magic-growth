import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildDraftCard, buildReviewCard } from './cards.mjs';

const messageId = /^om_[\w-]+$/;
const chatId = /^oc_[\w-]+$/;
const personId = /^ou_[\w-]+$/;
const requestPattern = /^(?:#需求|创建任务|提需求)(?:\s|[：:]|$)/u;
const revisePattern =
  /^(?:修改|打回|调整|补充修改)(?:\s+([a-f0-9]{12}))?(?:\s|[：:])+([\s\S]+)$/u;

export const digest = (text) =>
  createHash('sha256').update(text).digest('hex').slice(0, 32);

function safeJsonParse(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  if (typeof value !== 'string') return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function inbound(event, config) {
  if (
    event?.type !== 'im.message.receive_v1' ||
    event.chat_type !== 'group' ||
    event.sender_type !== 'user' ||
    !chatId.test(event.chat_id) ||
    !config.chats.has(event.chat_id) ||
    !personId.test(event.sender_id) ||
    !messageId.test(event.message_id) ||
    event.message_type !== 'text' ||
    typeof event.content !== 'string'
  )
    return null;

  const mentions = Array.isArray(event.mentions) ? event.mentions : [];
  const isBot = ({ id }) =>
    Boolean(id) && (id === config.bot || id === config.app);
  const addressed = mentions.some(isBot);
  if (!addressed) return null;
  const content = mentions
    .filter(isBot)
    .reduce((value, { key, name }) => {
      if (key) value = value.replaceAll(key, '');
      if (name) value = value.replaceAll(`@${name}`, '');
      return value;
    }, event.content)
    .replace(/^\s*<p>([^<>]*)<\/p>\s*$/u, '$1')
    .trim();
  const approval = /^确认需求\s+([a-f0-9]{12})\s+([a-f0-9]{12})$/u.exec(
    content,
  );
  const merge = /^确认合入\s+([a-f0-9]{12})\s+([a-f0-9]{40})$/u.exec(content);
  const revise = revisePattern.exec(content);
  if (!approval && !merge && !revise && !requestPattern.test(content))
    return null;

  return {
    id: event.message_id,
    chat: event.chat_id,
    root: messageId.test(event.root_id) ? event.root_id : event.message_id,
    parent: messageId.test(event.reply_to) ? event.reply_to : null,
    thread: /^(?:omt_|om_)[\w-]+$/.test(event.thread_id)
      ? event.thread_id
      : null,
    sender: event.sender_id,
    content,
    approval: approval?.slice(1) ?? null,
    ...(merge ? { merge: merge.slice(1) } : {}),
    ...(revise
      ? { revise: { id: revise[1] || null, feedback: revise[2].trim() } }
      : {}),
  };
}

export function inboundCardAction(event, config) {
  if (
    event?.type !== 'card.action.trigger' ||
    !chatId.test(event.chat_id) ||
    !config.chats.has(event.chat_id) ||
    !personId.test(event.operator_id) ||
    !messageId.test(event.message_id) ||
    typeof event.event_id !== 'string' ||
    !event.event_id.trim()
  )
    return null;

  const actionValue = safeJsonParse(event.action_value);
  const formValue = safeJsonParse(event.form_value);
  let cardAction = null;

  if (
    actionValue?.action === 'approve_request' &&
    /^[a-f0-9]{12}$/.test(actionValue.id ?? '') &&
    /^[a-f0-9]{12}$/.test(actionValue.revision ?? '')
  ) {
    cardAction = {
      action: 'approve_request',
      id: actionValue.id,
      revision: actionValue.revision,
    };
  } else if (
    actionValue?.action === 'approve_merge' &&
    /^[a-f0-9]{12}$/.test(actionValue.id ?? '') &&
    /^[a-f0-9]{40}$/.test(actionValue.head ?? '')
  ) {
    cardAction = {
      action: 'approve_merge',
      id: actionValue.id,
      head: actionValue.head,
    };
  } else if (
    typeof formValue?.feedback === 'string' &&
    formValue.feedback.trim()
  ) {
    cardAction = {
      action: 'request_revision',
      feedback: formValue.feedback.trim().slice(0, 1200),
    };
  }

  if (!cardAction) return null;

  return {
    id: `card_${event.event_id}`,
    chat: event.chat_id,
    sender: event.operator_id,
    messageId: event.message_id,
    token: typeof event.token === 'string' ? event.token : null,
    cardAction,
  };
}

function ensureColumn(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function openWorkflow(file) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const oldMask = process.umask(0o077);
  let db;
  try {
    db = new DatabaseSync(file);
  } finally {
    process.umask(oldMask);
  }
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS inbox (
      id TEXT PRIMARY KEY,
      event TEXT NOT NULL,
      handled INTEGER NOT NULL DEFAULT 0,
      error TEXT
    );
    CREATE TABLE IF NOT EXISTS requests (
      id TEXT PRIMARY KEY,
      origin TEXT NOT NULL,
      draft TEXT NOT NULL,
      revision TEXT NOT NULL,
      reply_id TEXT,
      approved_by TEXT,
      task_guid TEXT,
      task_url TEXT,
      task_reply_id TEXT,
      ack_reply_id TEXT
    );
    CREATE TABLE IF NOT EXISTS development_jobs (
      request_id TEXT PRIMARY KEY REFERENCES requests(id),
      status TEXT NOT NULL DEFAULT 'queued',
      started_at INTEGER,
      report TEXT,
      error TEXT,
      pr_url TEXT,
      notice TEXT,
      feedback TEXT,
      review_card_id TEXT
    );
  `);
  ensureColumn(db, 'requests', 'ack_reply_id', 'TEXT');
  ensureColumn(db, 'development_jobs', 'feedback', 'TEXT');
  ensureColumn(db, 'development_jobs', 'review_card_id', 'TEXT');
  return db;
}

export function recordEvent(db, event) {
  return (
    db
      .prepare('INSERT OR IGNORE INTO inbox (id, event) VALUES (?, ?)')
      .run(event.id, JSON.stringify(event)).changes > 0
  );
}

export async function processInbox(db, config, services) {
  const pending = db
    .prepare('SELECT * FROM inbox WHERE handled = 0 ORDER BY rowid')
    .all();
  const errors = [];
  for (const row of pending) {
    const event = JSON.parse(row.event);
    if (!config.chats.has(event.chat)) continue;
    if (
      config.message &&
      event.id !== config.message &&
      (event.approval ?? event.merge)?.[0] !==
        digest(config.message).slice(0, 12) &&
      event.cardAction?.id !== digest(config.message).slice(0, 12)
    )
      continue;
    try {
      if (event.cardAction) await handleCardAction(db, config, services, event);
      else if (event.revise) await handleRevise(db, config, services, event);
      else if (event.merge) await approveMerge(db, config, services, event);
      else if (event.approval) await approve(db, config, services, event);
      else await draftRequest(db, services, event);
      db.prepare('UPDATE inbox SET handled = 1, error = NULL WHERE id = ?').run(
        row.id,
      );
    } catch (error) {
      db.prepare('UPDATE inbox SET error = ? WHERE id = ?').run(
        error.message,
        row.id,
      );
      errors.push({ id: row.id, message: error.message });
    }
  }
  return errors;
}

async function draftRequest(db, services, event) {
  const id = digest(event.id).slice(0, 12);
  const read = db.prepare('SELECT * FROM requests WHERE id = ?');
  let request = read.get(id);
  if (!request) {
    if (services.ack) {
      try {
        await services.ack(event, id);
      } catch {
        /* non-fatal immediate ack */
      }
    }
    const draft = await services.draft(event);
    if (
      typeof draft.title !== 'string' ||
      !draft.title.trim() ||
      draft.title.length > 80 ||
      typeof draft.spec !== 'string' ||
      !draft.spec.trim() ||
      draft.spec.length > 6000 ||
      (draft.summary !== undefined &&
        (typeof draft.summary !== 'string' ||
          !draft.summary.trim() ||
          draft.summary.length > 2000)) ||
      typeof draft.needsDecision !== 'boolean'
    )
      throw new Error('需求草案结构无效');
    const json = JSON.stringify(draft);
    db.prepare(
      'INSERT OR IGNORE INTO requests (id, origin, draft, revision) VALUES (?, ?, ?, ?)',
    ).run(id, JSON.stringify(event), json, digest(json).slice(0, 12));
    request = read.get(id);
  }
  if (request.reply_id) return;
  const draft = JSON.parse(request.draft);
  const body = (draft.summary?.trim() || draft.spec).trim();
  const token = digest(`draft:${id}:${request.revision}`);
  let replyId;
  if (services.replyCard) {
    const card = buildDraftCard({
      id,
      revision: request.revision,
      title: draft.title,
      summary: body,
      needsDecision: draft.needsDecision,
    });
    replyId = await services.replyCard(event.id, card, token);
  } else {
    const footer = draft.needsDecision
      ? '请直接在本话题回复你的决定，再 @机器人 发送 #需求 生成新版。'
      : `确认无误后，请审批人在本话题 @机器人 发送：\n确认需求 ${id} ${request.revision}`;
    replyId = await services.reply(
      event.id,
      `# ${draft.title}\n\n${body}\n\n${footer}`,
      token,
      'markdown',
    );
  }
  db.prepare('UPDATE requests SET reply_id = ? WHERE id = ?').run(replyId, id);
}

async function sameThread(services, origin, replyId, event) {
  if (origin.chat !== event.chat) return false;
  if ([origin.root, origin.id, replyId].includes(event.root)) return true;
  if (event.parent && [origin.root, origin.id, replyId].includes(event.parent))
    return true;
  if (event.thread) {
    const expectedThread =
      origin.thread ?? (replyId ? await services.thread?.(replyId) : null);
    if (expectedThread && event.thread === expectedThread) return true;
  }
  return false;
}

async function canApprove(config, services, event, request) {
  if (
    !config.approvers.has(event.sender) ||
    !request ||
    !request.reply_id ||
    JSON.parse(request.draft).needsDecision
  )
    return false;
  const origin = JSON.parse(request.origin);
  return sameThread(services, origin, request.reply_id, event);
}

async function canApproveCard(config, event, request) {
  if (
    !config.approvers.has(event.sender) ||
    !request ||
    !request.reply_id ||
    JSON.parse(request.draft).needsDecision
  )
    return false;
  const origin = JSON.parse(request.origin);
  return origin.chat === event.chat;
}

async function approveMerge(db, config, services, event, options = {}) {
  const [id, head] = options.fromCard
    ? [event.cardAction.id, event.cardAction.head]
    : event.merge;
  const request = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
  const allowed = options.fromCard
    ? await canApproveCard(config, event, request)
    : await canApprove(config, services, event, request);
  if (!allowed) return false;
  const update = db
    .prepare(
      `
    UPDATE development_jobs
    SET report = json_set(report, '$.autoMergeHead', ?)
    WHERE request_id = ? AND status = 'published'
      AND json_extract(report, '$.reviewHead') = ?
  `,
    )
    .run(head, id, head);
  if (update.changes) return true;
  if (!options.fromCard) {
    await services.reply(
      event.id,
      '该提交尚未完成自动验收，或提交已更新。请以原话题最新的验收回执为准。',
      digest(`merge-unavailable:${event.id}`),
    );
  }
  return false;
}

async function approve(db, config, services, event, options = {}) {
  const [id, revision] = options.fromCard
    ? [event.cardAction.id, event.cardAction.revision]
    : event.approval;
  const request = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
  const allowed = options.fromCard
    ? await canApproveCard(config, event, request)
    : await canApprove(config, services, event, request);
  if (request?.revision !== revision || !allowed) return null;
  const origin = JSON.parse(request.origin);

  db.prepare(
    'UPDATE requests SET approved_by = COALESCE(approved_by, ?) WHERE id = ?',
  ).run(event.sender, id);
  if (!request.task_guid) {
    const task = await services.task({
      ...JSON.parse(request.draft),
      id,
      approver: request.approved_by ?? event.sender,
      source: `https://applink.feishu.cn/client/chat/open?openChatId=${origin.chat}`,
      token: digest(`task:${id}:${revision}`),
    });
    db.prepare(
      'UPDATE requests SET task_guid = ?, task_url = ? WHERE id = ?',
    ).run(task.guid, task.url, id);
    Object.assign(request, { task_guid: task.guid, task_url: task.url });
  }
  if (config.develop)
    db.prepare(
      'INSERT OR IGNORE INTO development_jobs (request_id) VALUES (?)',
    ).run(id);
  if (!request.task_reply_id) {
    const replyId = await services.reply(
      origin.id,
      `需求 ${id} 已确认并创建飞书任务\n${request.task_url}`,
      digest(`task-reply:${id}`),
    );
    db.prepare('UPDATE requests SET task_reply_id = ? WHERE id = ?').run(
      replyId,
      id,
    );
  }
  return request;
}

async function queueRevision(db, services, request, feedback, eventId) {
  const job = db
    .prepare('SELECT * FROM development_jobs WHERE request_id = ?')
    .get(request.id);
  if (!job || !['review', 'published', 'failed'].includes(job.status)) {
    return null;
  }
  const report = safeJsonParse(job.report) ?? {};
  const nextReport = {
    ...report,
    autoMergeHead: undefined,
    ciFixCount: 0,
  };
  db.prepare(
    `
    UPDATE development_jobs
    SET status = 'revise', feedback = ?, error = NULL, report = ?, notice = NULL
    WHERE request_id = ?
  `,
  ).run(feedback, JSON.stringify(nextReport), request.id);

  const origin = JSON.parse(request.origin);
  await services.reply(
    origin.id,
    `需求 ${request.id} 已收到修改意见，正在原分支继续调整并重跑检查。\n意见：${feedback.slice(0, 300)}`,
    digest(`revise-ack:${request.id}:${eventId}`),
  );
  return { job, report };
}

async function handleRevise(db, config, services, event) {
  if (!config.approvers.has(event.sender)) return;
  let request = null;
  if (event.revise.id) {
    const candidate = db
      .prepare('SELECT * FROM requests WHERE id = ?')
      .get(event.revise.id);
    if (
      candidate &&
      (await sameThread(
        services,
        JSON.parse(candidate.origin),
        candidate.reply_id,
        event,
      ))
    ) {
      request = candidate;
    }
  } else {
    const rows = db
      .prepare(
        `
        SELECT requests.* FROM requests
        JOIN development_jobs ON development_jobs.request_id = requests.id
        WHERE development_jobs.status IN ('review', 'published', 'failed')
        ORDER BY requests.rowid DESC
      `,
      )
      .all();
    for (const candidate of rows) {
      if (
        await sameThread(
          services,
          JSON.parse(candidate.origin),
          candidate.reply_id,
          event,
        )
      ) {
        request = candidate;
        break;
      }
    }
  }
  if (!request) return;
  await queueRevision(db, services, request, event.revise.feedback, event.id);
}

async function handleCardAction(db, config, services, event) {
  const { cardAction, token } = event;
  if (cardAction.action === 'approve_request') {
    const request = await approve(db, config, services, event, {
      fromCard: true,
    });
    if (request && token && services.updateCard) {
      const draft = JSON.parse(request.draft);
      try {
        await services.updateCard(
          token,
          buildDraftCard({
            id: request.id,
            revision: request.revision,
            title: draft.title,
            summary: draft.summary?.trim() || draft.spec,
            needsDecision: false,
            status: 'approved',
            taskUrl: request.task_url,
          }),
        );
      } catch {
        /* card token may expire after 30m */
      }
    }
    return;
  }

  if (cardAction.action === 'approve_merge') {
    const merged = await approveMerge(db, config, services, event, {
      fromCard: true,
    });
    if (merged && token && services.updateCard) {
      const row = db
        .prepare(
          `SELECT requests.draft, development_jobs.pr_url, development_jobs.report
           FROM development_jobs JOIN requests ON requests.id = development_jobs.request_id
           WHERE development_jobs.request_id = ?`,
        )
        .get(cardAction.id);
      if (row) {
        const draft = JSON.parse(row.draft);
        const report = safeJsonParse(row.report) ?? {};
        try {
          await services.updateCard(
            token,
            buildReviewCard({
              id: cardAction.id,
              title: draft.title,
              head: cardAction.head,
              prUrl: row.pr_url,
              screenshotUrl: report.evidence,
              status: 'merging',
            }),
          );
        } catch {
          /* card token may expire */
        }
      }
    }
    return;
  }

  if (cardAction.action === 'request_revision') {
    if (!config.approvers.has(event.sender)) return;
    const row = db
      .prepare(
        `SELECT requests.* FROM requests
         JOIN development_jobs ON development_jobs.request_id = requests.id
         WHERE development_jobs.review_card_id = ?`,
      )
      .get(event.messageId);
    if (!row) return;
    const origin = JSON.parse(row.origin);
    if (origin.chat !== event.chat) return;
    const queued = await queueRevision(
      db,
      services,
      row,
      cardAction.feedback,
      event.id,
    );
    if (queued && token && services.updateCard) {
      const draft = JSON.parse(row.draft);
      try {
        await services.updateCard(
          token,
          buildReviewCard({
            id: row.id,
            title: draft.title,
            head: queued.report.reviewHead ?? '',
            prUrl: queued.job.pr_url,
            screenshotUrl: queued.report.evidence,
            status: 'revising',
            feedback: cardAction.feedback,
          }),
        );
      } catch {
        /* card token may expire */
      }
    }
  }
}

function normalizeCardMarkdown(text) {
  return String(text ?? '')
    .trim()
    .replace(/^#{1,6}\s+(.+)$/gmu, '**$1**');
}

function baseCard({
  title,
  subtitle,
  template,
  iconToken,
  tagText,
  tagColor,
  elements,
}) {
  return {
    schema: '2.0',
    config: {
      update_multi: true,
      width_mode: 'default',
    },
    header: {
      title: { tag: 'plain_text', content: title.slice(0, 100) },
      ...(subtitle
        ? { subtitle: { tag: 'plain_text', content: subtitle.slice(0, 100) } }
        : {}),
      template,
      ...(iconToken
        ? { icon: { tag: 'standard_icon', token: iconToken } }
        : {}),
      ...(tagText
        ? {
            text_tag_list: [
              {
                tag: 'text_tag',
                text: { tag: 'plain_text', content: tagText },
                color: tagColor ?? template,
              },
            ],
          }
        : {}),
    },
    body: {
      direction: 'vertical',
      padding: '12px 12px 20px 12px',
      vertical_spacing: '12px',
      elements,
    },
  };
}

export function buildDraftCard({
  id,
  revision,
  title,
  summary,
  needsDecision,
  status = 'pending',
  taskUrl,
}) {
  const isApproved = status === 'approved';
  const template = isApproved ? 'green' : needsDecision ? 'yellow' : 'blue';
  const tint = isApproved
    ? 'green-50'
    : needsDecision
      ? 'yellow-50'
      : 'blue-50';
  const border = isApproved
    ? 'green-100'
    : needsDecision
      ? 'yellow-100'
      : 'blue-100';
  const tagText = isApproved
    ? '已确认开工'
    : needsDecision
      ? '待拍板'
      : '待确认开工';

  const elements = [
    {
      tag: 'interactive_container',
      width: 'fill',
      has_border: true,
      border_color: border,
      corner_radius: '8px',
      background_style: tint,
      padding: '12px 12px 12px 12px',
      vertical_spacing: '6px',
      elements: [
        {
          tag: 'markdown',
          content: normalizeCardMarkdown(summary),
          text_size: 'normal',
        },
      ],
    },
  ];

  if (isApproved) {
    elements.push({
      tag: 'markdown',
      content: taskUrl
        ? `<font color='green'>已确认并进入自动开发队列。</font> [查看飞书任务](${taskUrl})`
        : "<font color='green'>已确认并进入自动开发队列。</font>",
      text_size: 'notation',
    });
  } else if (needsDecision) {
    elements.push({
      tag: 'markdown',
      content:
        "<font color='grey'>请直接在本话题回复你的决定，再 @机器人 发送 #需求 生成可确认版本。</font>",
      text_size: 'notation',
    });
  } else {
    elements.push({
      tag: 'column_set',
      flex_mode: 'none',
      horizontal_spacing: '8px',
      columns: [
        {
          tag: 'column',
          width: 'weighted',
          weight: 1,
          elements: [
            {
              tag: 'button',
              text: { tag: 'plain_text', content: '确认开工' },
              type: 'primary_filled',
              width: 'fill',
              confirm: {
                title: { tag: 'plain_text', content: '确认启动自动开发？' },
                text: {
                  tag: 'plain_text',
                  content: `确认后将创建飞书任务并自动开始开发需求 ${id}。`,
                },
              },
              behaviors: [
                {
                  type: 'callback',
                  value: { action: 'approve_request', id, revision },
                },
              ],
            },
          ],
        },
      ],
    });
    elements.push({
      tag: 'markdown',
      content: `<font color='grey'>也可直接回复：确认需求 ${id} ${revision}；如需调整请在本话题补充后重新 @机器人 #需求</font>`,
      text_size: 'notation',
    });
  }

  return baseCard({
    title,
    subtitle: `需求 ${id} · 版本 ${revision}`,
    template,
    iconToken: 'approval_colorful',
    tagText,
    tagColor: template,
    elements,
  });
}

export function buildReviewCard({
  id,
  title,
  head,
  prUrl,
  screenshotUrl,
  status = 'ready',
  feedback,
}) {
  const shortHead = head.slice(0, 7);
  const isMerging = status === 'merging';
  const isRevising = status === 'revising';
  const template = isRevising ? 'orange' : 'green';
  const tint = isRevising ? 'orange-50' : 'green-50';
  const border = isRevising ? 'orange-100' : 'green-100';
  const tagText = isMerging
    ? '合并上线中'
    : isRevising
      ? '打回修改中'
      : '待确认上线';

  const lines = [
    `**需求**：${title || id}`,
    `**自动检查**：构建、类型检查、Lint、测试与 CI 均已通过`,
    `**代码变更**：[查看 GitHub PR](${prUrl})（\`${shortHead}\`）`,
  ];
  if (screenshotUrl) {
    lines.push(`**界面截图**：[下载桌面与移动端截图](${screenshotUrl})`);
  }

  const elements = [
    {
      tag: 'interactive_container',
      width: 'fill',
      has_border: true,
      border_color: border,
      corner_radius: '8px',
      background_style: tint,
      padding: '12px 12px 12px 12px',
      vertical_spacing: '6px',
      elements: [
        {
          tag: 'markdown',
          content: lines.join('\n'),
          text_size: 'normal',
        },
      ],
    },
  ];

  if (isMerging) {
    elements.push({
      tag: 'markdown',
      content:
        "<font color='green'>已授权合入 main，合并后将自动部署到线上环境并在本话题通知。</font>",
      text_size: 'notation',
    });
  } else if (isRevising) {
    elements.push({
      tag: 'markdown',
      content: `<font color='orange'>已收到修改意见，正在原分支继续修改并重跑检查。</font>${feedback ? `\n> ${feedback.slice(0, 200)}` : ''}`,
      text_size: 'notation',
    });
  } else {
    elements.push({
      tag: 'column_set',
      flex_mode: 'none',
      horizontal_spacing: '8px',
      columns: [
        {
          tag: 'column',
          width: 'weighted',
          weight: 1,
          elements: [
            {
              tag: 'button',
              text: { tag: 'plain_text', content: '确认合并并上线' },
              type: 'primary_filled',
              width: 'fill',
              confirm: {
                title: { tag: 'plain_text', content: '确认合入 main 并上线？' },
                text: {
                  tag: 'plain_text',
                  content: `确认后将合并提交 ${shortHead} 到 main 并自动发布到生产环境。`,
                },
              },
              behaviors: [
                {
                  type: 'callback',
                  value: { action: 'approve_merge', id, head },
                },
              ],
            },
          ],
        },
        {
          tag: 'column',
          width: 'weighted',
          weight: 1,
          elements: [
            {
              tag: 'button',
              text: { tag: 'plain_text', content: '查看 PR' },
              type: 'default',
              width: 'fill',
              behaviors: [{ type: 'open_url', default_url: prUrl }],
            },
          ],
        },
      ],
    });
    elements.push({
      tag: 'form',
      name: 'revise_form',
      direction: 'vertical',
      vertical_spacing: '8px',
      elements: [
        {
          tag: 'input',
          name: 'feedback',
          required: true,
          width: 'fill',
          input_type: 'multiline_text',
          rows: 2,
          max_length: 800,
          label: { tag: 'plain_text', content: '需要调整？直接写修改意见：' },
          placeholder: {
            tag: 'plain_text',
            content: '例如：把按钮文案改成「保存」，并补一个空状态提示',
          },
        },
        {
          tag: 'button',
          name: 'submit_revise',
          text: { tag: 'plain_text', content: '打回修改' },
          type: 'danger',
          width: 'fill',
          form_action_type: 'submit',
        },
      ],
    });
    elements.push({
      tag: 'markdown',
      content: `<font color='grey'>也可直接回复：确认合入 ${id} ${head}，或 @机器人 修改：具体意见</font>`,
      text_size: 'notation',
    });
  }

  return baseCard({
    title: isMerging
      ? '已授权合入并上线'
      : isRevising
        ? '已打回修改'
        : '自动验收通过，待确认上线',
    subtitle: `需求 ${id} · 提交 ${shortHead}`,
    template,
    iconToken: 'todo_colorful',
    tagText,
    tagColor: template,
    elements,
  });
}

export function buildDeployedCard({ id, title, release, siteUrl, prUrl }) {
  const lines = [
    `**需求**：${title || id}`,
    `**上线版本**：\`${release}\``,
    `**健康检查**：已通过，可直接访问使用`,
  ];
  const elements = [
    {
      tag: 'interactive_container',
      width: 'fill',
      has_border: true,
      border_color: 'green-100',
      corner_radius: '8px',
      background_style: 'green-50',
      padding: '12px 12px 12px 12px',
      vertical_spacing: '6px',
      elements: [
        {
          tag: 'markdown',
          content: lines.join('\n'),
          text_size: 'normal',
        },
      ],
    },
  ];
  const columns = [];
  if (siteUrl) {
    columns.push({
      tag: 'column',
      width: 'weighted',
      weight: 1,
      elements: [
        {
          tag: 'button',
          text: { tag: 'plain_text', content: '打开线上系统' },
          type: 'primary_filled',
          width: 'fill',
          behaviors: [{ type: 'open_url', default_url: siteUrl }],
        },
      ],
    });
  }
  if (prUrl) {
    columns.push({
      tag: 'column',
      width: 'weighted',
      weight: 1,
      elements: [
        {
          tag: 'button',
          text: { tag: 'plain_text', content: '查看 PR' },
          type: columns.length ? 'default' : 'primary_filled',
          width: 'fill',
          behaviors: [{ type: 'open_url', default_url: prUrl }],
        },
      ],
    });
  }
  if (columns.length) {
    elements.push({
      tag: 'column_set',
      flex_mode: 'none',
      horizontal_spacing: '8px',
      columns,
    });
  }

  return baseCard({
    title: '新版本已自动上线',
    subtitle: `需求 ${id} · ${release}`,
    template: 'green',
    iconToken: 'lark-logo_colorful',
    tagText: '已上线',
    tagColor: 'green',
    elements,
  });
}

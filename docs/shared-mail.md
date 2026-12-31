# Tattoo 内部测试邮件

生产 Compose 默认使用 `tattoo@magiclightai.com`，收件名单为空，收发开关关闭。将邮箱追加到 Worker 的 `GMAIL_DELEGATION_MAILBOXES`，保留原有建联地址。Caddy 的 `TATTOO_MAIL_SOURCE` 默认为回环地址，仅在确认直连的 TKE 固定出口或专用内网源地址后设置为该地址；若经过共享代理，不要放行代理地址。先核验非授权来源被拒绝，再启用测试。

1. 先用受控环境执行已审查的 `0051_shared_mail.sql` 迁移，兼容试运行版本已建的邮件表。内网网关仅允许 Tattoo API 访问 `/api/internal/mail/v1`，公网入口阻断该路径。该路由使用独立服务鉴权而非成员会话。
2. 请开发者在两个 API 配置独立 `TATTOO_MAIL_SERVICE_TOKEN`（至少 32 字符），不下发浏览器。Growth API、Worker 同步配置 `TATTOO_MAIL_ADDRESS` 和 `TATTOO_MAIL_TEST_RECIPIENTS`（逗号分隔内部测试地址）。必须分配未进入建联池的独立真实邮箱，不能用同一邮箱的别名。
3. 确认 Worker 的 Workspace 委派允许该邮箱，先设 `TATTOO_MAIL_WORKER=true` 并保持 `TATTOO_MAIL_SEND` 关闭。每分钟检查一次，暂停发送时仍同步带原信引用的回复。重启回看 7 天，更早的遗漏需另行核对。
4. 先验证试发入队、同键复用及取消，再清点待发项，确认后才开启 `TATTOO_MAIL_SEND=true`。每个滚动 24 小时最多 10 个发送中、已发送或待核对的测试任务；排队超过 24 小时不发。每次修改环境配置后重启对应进程。
5. 用指定内部邮箱收信、回复，确认同一原信仅有一条对应事件。`sent` 不是送达凭证；`uncertain` 人工核对，不重复提交。回退关闭发送开关，独立保留收件。营销群发未开放。

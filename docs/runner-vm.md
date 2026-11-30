# 独立常驻 Runner VM（`guangmo-runner`）

用于托管飞书 AI-native 研发工作流（`intake` / `develop` / `sync`），与生产业务机 `guangmo-growth` 彻底隔离，不再依赖个人开发机。

## 资源规格

- **GCP 项目 / 区域**：`magiclight-2025` / `asia-southeast1-b`
- **实例**：`guangmo-runner`（`e2-standard-2`，2 vCPU / 8GB RAM，50GB 磁盘）
- **网络隔离**：复用 `guangmo-growth` VPC，仅放行 IAP SSH（`35.235.240.0/20:22`），**不开放 80/443 或任何公网入站端口**（飞书通过出站 WebSocket 长连接通信）。
- **服务账号**：`guangmo-runner@magiclight-2025.iam.gserviceaccount.com`（最小权限，无生产数据库或生产 VM 控制权限）。

## 初始化与日常运维

```bash
# 1. 创建 VM（幂等）
bash deploy/gcp/provision-runner.sh

# 2. 通过 IAP SSH 登录查看状态
gcloud compute ssh guangmo-runner --project=magiclight-2025 \
  --zone=asia-southeast1-b --tunnel-through-iap

# 3. 机上查看三项常驻服务与日志
sudo systemctl status guangmo-feishu-intake guangmo-feishu-develop guangmo-feishu-sync
sudo journalctl -u guangmo-feishu-intake -n 50 --no-pager
sudo journalctl -u guangmo-feishu-develop -n 50 --no-pager
sudo journalctl -u guangmo-feishu-sync -n 50 --no-pager
```

## 机上敏感配置（不入 Git）

- `/etc/guangmo-runner/env`（权限 `640`，属组 `runner`）：配置 `FEISHU_WORKFLOW_CHATS`、`FEISHU_WORKFLOW_APPROVERS`、`FEISHU_WORKFLOW_DB`、`FEISHU_WORKFLOW_SITE_URL`、`PATH` 等。
- `~runner/.lark-cli/`：飞书机器人凭据（仅 bot 身份）。
- `~runner/.codex/`：Codex CLI 配置与 API Key。
- `~runner/.config/gh/`：GitHub CLI 认证。

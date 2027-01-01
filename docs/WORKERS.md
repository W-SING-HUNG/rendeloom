# 在 Cloudflare Workers + D1 上部署 RendeLoom

[English](WORKERS.en.md) · [Docker 与 SQLite 部署、备份及升级](DEPLOYMENT.md)

RendeLoom 的 Worker 构建产物为 `dist/server/index.js`。它包含网页、脚本、样式、图片及生成的源码下载，无需单独配置静态资产服务。运行时只需要名为 `DB` 的 D1 数据库绑定。Node.js 24 用于测试和构建，不是在 Cloudflare 上运行 Node 服务器。

下面先在电脑上运行独立的 D1 本地实例，再介绍如何由部署者选择是否正式上线。本地步骤无需 Cloudflare 账户。

## 1. 准备源码

安装 [Node.js 24](https://nodejs.org/en/download)。在一个新目录克隆本项目：

```sh
git clone https://github.com/W-SING-HUNG/rendeloom.git
cd rendeloom
```

也可以下载所需版本的具名源码 ZIP，按[本地开发指南](LOCAL_DEVELOPMENT.md)校验后解压，进入包含 `package.json` 的目录。两种来源使用相同的构建命令：

```sh
node --version
npm test
npm run release:source
npm run build
npm run verify:downloads
npx --yes wrangler@4.177.0 --version
```

先生成源码下载，再构建 Worker。干净的 Git 克隆和具名源码 ZIP 均不包含生成的下载归档；默认生成本版本的 ZIP 及校验文件。已有站点升级时，如需保留曾公开的所有旧版本下载，应按[历史下载保留步骤](DEPLOYMENT.md#workers-and-d1)提供经校验的原始归档，再执行 `npm run verify:downloads -- --with-history`。不要用新文件覆盖旧版归档。

应用本身没有 npm 运行时依赖。Wrangler 是 Cloudflare 的部署工具，这里通过固定版本的命令使用，首次获取 CLI 时需访问 npm 软件包仓库，不修改应用的依赖清单。示例在 Node.js 24 与 Wrangler 4.177.0 上完成本地 D1 迁移、运行及打包检查；更换 CLI 版本时先重复本地检查。参阅[安装 Wrangler](https://developers.cloudflare.com/workers/wrangler/install-and-update/)。

## 2. 配置及初始化本地 D1

在项目根目录新建 `wrangler.local.jsonc`，复制以下完整配置：

```json
{
  "name": "rendeloom-local",
  "main": "dist/server/index.js",
  "compatibility_date": "2026-12-01",
  "no_bundle": true,
  "find_additional_modules": false,
  "workers_dev": false,
  "preview_urls": false,
  "observability": {
    "logs": { "enabled": false, "invocation_logs": false },
    "traces": { "enabled": false }
  },
  "d1_databases": [{
    "binding": "DB",
    "database_name": "rendeloom-local",
    "database_id": "00000000-0000-4000-8000-000000000001",
    "migrations_dir": "drizzle",
    "remote": false
  }]
}
```

- 固定使用入口 `dist/server/index.js`、绑定名 `DB` 与迁移目录 `drizzle`。构建产物已是完整 JavaScript 模块，因此关闭二次打包和额外模块扫描，无需 `assets`、`nodejs_compat` 或其他绑定。
- 示例 UUID 只供本机 D1 仿真使用，不代表现场或云端数据库。保留 `remote: false`、关闭公网地址及预览 URL。不要使用此配置发布。
- 本地数据库保存在 `.wrangler/state`。同一目录、同一配置和同一存储路径用于以下所有本地操作。不要将该目录、环境文件或带真实资源标识的部署配置发布到公开仓库。

对新建的本地数据库执行：

```sh
npx --yes wrangler@4.177.0 d1 migrations list DB --local --persist-to .wrangler/state --config wrangler.local.jsonc
npx --yes wrangler@4.177.0 d1 migrations apply DB --local --persist-to .wrangler/state --config wrangler.local.jsonc
npx --yes wrangler@4.177.0 d1 migrations list DB --local --persist-to .wrangler/state --config wrangler.local.jsonc
npx --yes wrangler@4.177.0 d1 execute DB --local --persist-to .wrangler/state --config wrangler.local.jsonc --command "SELECT name FROM d1_migrations ORDER BY id;"
```

1.22.0 与 1.22.1 均包含从 `0001_auth.sql` 至 `0012_response_transfers.sql` 的 12 个迁移文件。首次 list 显示待执行迁移；apply 后再次 list 应显示没有剩余迁移，账本列出全部 12 个文件。Wrangler 管理 D1 的 `d1_migrations` 记录，不需要手工拆分 SQL 文件或另建数据库表。

启动本地服务：

```sh
npx --yes wrangler@4.177.0 dev --local --ip 127.0.0.1 --port 8787 --inspector-ip 127.0.0.1 --inspector-port 9230 --persist-to .wrangler/state --config wrangler.local.jsonc
```

看到本地服务就绪后，打开 <http://127.0.0.1:8787>。在另一个终端运行（Windows 也可使用 `curl.exe`）：

```sh
curl --fail http://127.0.0.1:8787/healthz
```

应返回 HTTP 200 及 `{"status":"ok"}`。使用虚构的账号与来宾资料，试一遍注册登录、发起邀约、匿名回应、定档、系列安排、创建预约链接、预约确认及日历下载。按 **Ctrl+C** 停止，重复 dev 命令，原有本地资料仍可使用。开发终端可能显示请求路径，勿用真实私人邀请或订阅链接测试。上述命令只使用本机数据库；不添加 `--remote`，不启用公网隧道。

已通过本地验证的 1.22.0 包含 12 个已记录的 D1 迁移；独立本地 Worker 实际完成组队、投票、定档、日历下载、共享日程冲突校验、预约及私人回执、密码确认后的账户导出，并在停止和重启后读回原账号及活动。操作说明与选项见 [D1 迁移](https://developers.cloudflare.com/d1/reference/migrations/)及 [Workers 本地开发](https://developers.cloudflare.com/workers/local-development/)。

## 3. 发布前检查包

停止本地服务后，在同一项目目录执行：

```sh
npx --yes wrangler@4.177.0 deploy --dry-run --outdir .wrangler/dry-run --config wrangler.local.jsonc
```

该命令只准备部署包，不上传 Worker，也不修改云端 D1。查看输出中的 `env.DB` 绑定和 Total Upload。以 1.22.0 为例，只含当前下载归档的干净构建有 84 项资源，入口文件为 7,975,692 字节；保留全部 20 个旧版下载的构建有 124 项资源，入口文件为 14,609,409 字节。两种构建均通过了 Wrangler 的本地打包检查。两者不是同一个下载集合。按当前 [Workers 容量限制](https://developers.cloudflare.com/workers/platform/limits/)检查实际上传大小、启动时间和 CPU / 内存限制，以及 [D1 容量限制](https://developers.cloudflare.com/d1/platform/limits/)。本地运行结果不代表云端账户的配额和并发容量。

## 4. 正式上线（仅在确认要部署时）

本节才会使用 Cloudflare 账户、创建资源或发布服务，可能产生使用费用。先确认自己的账户、唯一的 Worker 名称、专用新 D1 数据库名称及要使用的托管套餐。以下操作由部署者在自己的终端执行。

```sh
npx --yes wrangler@4.177.0 login
npx --yes wrangler@4.177.0 whoami
```

复制 `wrangler.local.jsonc` 为 `wrangler.deploy.jsonc`，将 `name` 设为自己的未使用 Worker 名称，并在根配置中填入所选账户的 `account_id`（账户信息中显示的 ID）。创建资源之前核对账户，避免在已有 Worker 中发布：`deploy` 会更新同名 Worker。此时尚不发布，数据库 ID 暂保留示例值。

```sh
npx --yes wrangler@4.177.0 d1 create YOUR_NEW_DATABASE_NAME --update-config=false --config wrangler.deploy.jsonc
```

将 `YOUR_NEW_DATABASE_NAME` 替换为自己的新数据库名称，并保留命令返回的真实名称及 UUID。不要用自动添加配置的方式覆盖已有部署。

在 `wrangler.deploy.jsonc` 中核对并完成以下部署配置：

| 字段 | 设置 |
| --- | --- |
| `name` | 自己账户中新建的专用 Worker 名称 |
| `account_id` | 已核对的自己账户 ID |
| `d1_databases[0].database_name` | 刚创建的实际 D1 名称 |
| `d1_databases[0].database_id` | 刚返回的实际 D1 UUID |
| `workers_dev` | 若明确希望使用自己的 `workers.dev` 地址，则设为 `true`；或保持 `false`，另行配置自己有权限的 [HTTPS 自定义域名](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) |

保持绑定名 `DB`、迁移目录、构建入口及隐私日志设置不变。保持 `preview_urls: false`，以创建命令返回的真实数据库 UUID 替换第 2 节占位值；不要公开发布账号、凭证或生产环境文件。确认实际账户和数据库，再查看待迁移列表：

```sh
npx --yes wrangler@4.177.0 d1 info YOUR_NEW_DATABASE_NAME --config wrangler.deploy.jsonc
npx --yes wrangler@4.177.0 d1 migrations list YOUR_NEW_DATABASE_NAME --remote --config wrangler.deploy.jsonc
npx --yes wrangler@4.177.0 deploy --dry-run --outdir .wrangler/dry-run --config wrangler.deploy.jsonc
```

确认目标确为自己的**空数据库**、对应的 12 个迁移及实际 Worker 名称无误后，以下命令会写入云端并发布：

```sh
npx --yes wrangler@4.177.0 d1 migrations apply YOUR_NEW_DATABASE_NAME --remote --config wrangler.deploy.jsonc
npx --yes wrangler@4.177.0 d1 migrations list YOUR_NEW_DATABASE_NAME --remote --config wrangler.deploy.jsonc
npx --yes wrangler@4.177.0 deploy --config wrangler.deploy.jsonc
```

待迁移列表应为空。通过部署后实际授权的 HTTPS 域名检查 `/healthz`、注册、登录、两种活动定档、团队权限、真实测试预约及日历下载，再开放给参与者。Worker 直接使用请求的真实来源与协议；Node 部署的 `HOST`、`PORT`、`DATABASE_PATH` 或 `PUBLIC_ORIGIN` 不用于此部署路径。

在云端配置及代理中关闭包含请求完整 URL 的 invocation logs、traces、Logpush 或其他访问日志。私人邀请与日历订阅链接的访问凭据可能位于 URL 路径。预约管理链接的私密密钥位于 URL 片段（# 后），预约标识本身也属于私人内容，因此仅移除查询参数不够；监控不含私人内容的健康状态、错误率及响应时间即可。详见 [Workers 日志](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)和[安全说明](SECURITY.md)。

### 更新已有数据库

以上新建及首次迁移命令不用于已有生产数据库。按[升级与恢复步骤](DEPLOYMENT.md#updating-an-existing-installation)保留原 Worker 及数据库绑定，先确认已有迁移记录与实际数据库结构。由其他托管流程手工应用过部分 SQL 的旧库，不能仅凭一个空 `d1_migrations` 账本就重新执行初始迁移。用托管平台支持的迁移流程核对已完成内容。

升级前暂停所有会改变数据的访问，建立授权的完整私有备份并在独立环境中实际恢复验证；依据 [D1 Time Travel 与备份](https://developers.cloudflare.com/d1/reference/time-travel/)选择适用的恢复方式。Worker 版本回退不会恢复数据库。SQLite 文件版的备份、预检或 `PRAGMA integrity_check` 命令不用来检查云端 D1；D1 采用其自身的迁移记录和恢复流程。

## 常见问题

| 现象 | 检查 |
| --- | --- |
| `/healthz` 非 200 | 检查构建入口、`DB` 绑定及目标数据库，查看迁移 list 与账本。本地命令和 dev 必须使用相同配置及存储路径；不要删除数据库来修复迁移。 |
| 本地地址无法启动 | 确认应用端口 8787 与调试端口 9230 未被占用。本指南显式指定回环地址和调试端口，避免自动枚举网卡或端口。若容器不支持回环网络，应使用支持本地开发的环境。 |
| 源码下载缺失或仍为旧版 | 在目标版本目录先执行 `npm run release:source`，再执行 `npm run build`。升级站点保留原始历史归档及校验文件。 |
| 登录或管理操作被拒绝 | 本地测试保持同一个回环 HTTP 地址；公开部署使用同一个最终 HTTPS 域名。核对账户、会话和数据库绑定。 |
| 容量或启动限制 | 查看实际 dry-run 大小及部署报告，使用合适的托管套餐或[自托管方式](DEPLOYMENT.md)。不要为了满足 CPU 配额而降低密码哈希强度、删减日历记录或删除已公开的历史归档。 |

配置与命令参考：[Wrangler 配置](https://developers.cloudflare.com/workers/wrangler/configuration/) · [Workers 命令](https://developers.cloudflare.com/workers/wrangler/commands/workers/) · [D1 命令](https://developers.cloudflare.com/workers/wrangler/commands/d1/)。

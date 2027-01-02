# 本地开发与维护

[English](LOCAL_DEVELOPMENT.en.md) · [回到项目说明](../README.md)

## 选择工作方式

| 目的 | 从哪里开始 |
| --- | --- |
| 先看看邀约如何填写 | 打开[在线示例](https://rendeloom.aurora-starl-7757.chatgpt.site/demo?lang=zh)，无需注册。 |
| 在电脑上使用或改代码 | 下载并解压[当前主分支源码 ZIP](https://github.com/W-SING-HUNG/rendeloom/archive/refs/heads/main.zip)。 |
| 使用固定发行版本 | 在[发行页](https://github.com/W-SING-HUNG/rendeloom/releases/latest)取得同一版本的具名 ZIP 和 SHA-256 清单，核对后解压。 |
| 维护分支、接收更新 | 克隆 [GitHub 仓库](https://github.com/W-SING-HUNG/rendeloom)，使用主分支开发；维护已发行版本时，切换到对应标签。 |
| 为其他人提供服务 | 按[部署指南](DEPLOYMENT.md)配置域名、HTTPS、持久存储和备份。 |

### 核对下载文件

在[最新发行版](https://github.com/W-SING-HUNG/rendeloom/releases/latest)的 **Assets** 中，将同一版本的 `rendeloom-VERSION.zip` 和 `SHA256SUMS-VERSION.txt` 保存到一个空目录。清单对应的是这份具名 ZIP，而不是 GitHub 自动生成的 *Source code (zip)* 或 *tar.gz*。

先进入该目录校验，再解压：

| 系统 | 命令 | 通过时的结果 |
| --- | --- | --- |
| Windows PowerShell | `Get-FileHash .\rendeloom-*.zip -Algorithm SHA256` | **Hash** 与校验清单第一列完全相同，字母大小写不限。 |
| macOS | `shasum -a 256 -c SHA256SUMS-*.txt` | ZIP 文件名后显示 `OK`。 |
| Linux | `sha256sum -c SHA256SUMS-*.txt` | ZIP 文件名后显示 `OK`。 |

## 开始、停止与再次启动

1. 安装 Node.js 24，在**有 `package.json` 的目录**打开终端，运行 `node --version` 确认是 v24。
2. 运行 `npm start`，等终端显示监听地址，打开 <http://127.0.0.1:3000>。Windows 若限制运行 `npm.ps1`，直接输入 `npm.cmd start`。
3. 按 Ctrl+C 停止。用同一目录再次启动，账号和日程仍在 `data/rendeloom.sqlite`。不要将数据库或备份放在 `public/` 下，也不要提交到版本库。
4. 开发界面时，`npm run dev` 默认使用内存数据，退出后清空。要保留测试数据，使用 `npm start`。

**3000 端口已被占用？** Windows PowerShell 使用 `$env:PORT='3030'; npm.cmd start`；macOS/Linux 使用 `PORT=3030 npm start`，然后打开 <http://127.0.0.1:3030>。Windows 的端口设置保留在当前终端，关掉窗口或运行 `Remove-Item Env:PORT` 即可恢复默认。常规本地开发保持回环地址；跨设备共享请使用 HTTPS 部署。

## 修改后检查什么

从项目目录运行 `npm test` 检查业务逻辑，`npm run release:source` 生成具名源码归档，`npm run build` 构建 Worker。

### 在本机运行浏览器检查

在 Node.js 24 和 Python 3.12 环境中安装浏览器测试所需的工具：

```sh
python -m pip install -r scripts/browser-requirements.txt
python -m playwright install chromium
python scripts/browser-checks.py --list
python scripts/browser-checks.py
```

最后一条命令逐项运行[正式工作流](../.github/workflows/browser.yml)中的全部浏览器检查，使用临时账户和回环服务，不需要线上账号。推荐先在 Python 虚拟环境中安装，Linux 可用 `python -m playwright install --with-deps chromium` 补齐系统依赖。已有 Chrome 或 Chromium 时，也可用 `CHROME_BIN` 指定其可执行文件的绝对路径。

- **只检查一组**：例如 `python scripts/browser-checks.py --group experience`。`--list --json` 会列出每项检查及对应的视口参数。
- **查看结果**：每次在 `test-results/browser/` 下创建独立目录，保留每项的原始输出和 `report.json`。一项失败后，其余项继续执行；最终退出码为第一项失败的退出码。
- **控制资源**：默认一次运行一项。资源充足时可以使用 `--jobs 2`，最多三项。日常排查仍建议按组顺序运行，避免浏览器争用资源。

## 更新前留下能恢复的副本

先用 `npm run backup -- <新备份文件路径>` 创建在线快照，再用 `npm run verify:backup -- <备份文件路径>` 校验。命令中的路径替换为自己的文件名；上级目录须已存在，文件名必须尚未使用。运行实例若指定了 `DATABASE_PATH`，备份时请设置为同一个数据库。对于 D1，应使用部署平台的备份功能。

在目标版本的项目目录中执行 `npm run --silent preflight:upgrade -- <备份文件路径>`。命令先核对目标版本迁移文件是否齐全，再只读检查备份的完整性、外键、迁移记录和实际数据库结构，并输出一行 JSON。退出码 0（`ready`）表示结构已符合目标版本；2（`migration_required`）表示识别到完整旧结构，`pendingMigrations` 列出剩余迁移；1（`rejected`）表示检查未通过，应按 `reason` 处理，不要启动升级。`source` 以实际迁移记录为准，不推测旧应用版本。活动 WAL 数据库可能创建或使用伴随日志文件；检查结果只代表读取时的已提交状态，不会暂停其他写入。此命令不适用于 D1。

使用现有在线备份命令，把已校验的快照备份到**新的私人目录和新文件名**（指定 `DATABASE_PATH` 为原快照路径，备份命令拒绝覆盖）。从新版本项目用 `DATABASE_PATH` 指向这份独立副本并换一个端口启动；不要让新版本直接打开原快照或正式数据库。在副本上重新执行升级预检，确认退出码为 0，再检查 `/healthz` 和已有邀约、回应、权限、预约及日历等业务。正式切换前暂停所有请求和写入，重新备份并核验，保留旧版本及其对应快照。恢复到旧快照会丢失快照之后的数据变化，不应只回退应用代码或贸然覆盖已恢复写入的数据库。[完整恢复与回滚步骤](DEPLOYMENT.md#back-up-upgrade-and-restore-sqlite)

[维护预约时区数据](TIME-ZONES.md#日期与时区规则)。

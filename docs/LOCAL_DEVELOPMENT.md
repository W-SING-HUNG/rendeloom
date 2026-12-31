# 本地开发与维护

[English](LOCAL_DEVELOPMENT.en.md) · [回到项目说明](../README.md)

## 选择工作方式

| 目的 | 从哪里开始 |
| --- | --- |
| 先看看邀约如何填写 | 打开[在线示例（1.7.2）](https://rendeloom.aurora-starl-7757.chatgpt.site/demo?lang=zh)，无需注册。 |
| 在电脑上使用或改代码 | 下载并解压[当前主分支源码 ZIP](https://github.com/W-SING-HUNG/rendeloom/archive/refs/heads/main.zip)。 |
| 使用固定发行版本 | 在[发行页](https://github.com/W-SING-HUNG/rendeloom/releases/latest)取得同一版本的具名 ZIP 和 SHA-256 清单，核对后解压。 |
| 维护分支、接收更新 | 克隆 [GitHub 仓库](https://github.com/W-SING-HUNG/rendeloom)，使用主分支开发；维护已发行版本时，切换到对应标签。 |
| 为其他人提供服务 | 按[部署指南](DEPLOYMENT.md)配置域名、HTTPS、持久存储和备份。 |

发布页提供的校验值对应同一版本的具名源码 ZIP。GitHub 自动生成的源码归档采用另一种打包方式。把 ZIP 和清单放在同一目录，选择相应命令（以[正式发行版 1.8.0](https://github.com/W-SING-HUNG/rendeloom/releases/tag/v1.8.0)为例）：

| 系统 | 核对方法 |
| --- | --- |
| Windows PowerShell | `Get-FileHash .\rendeloom-1.8.0.zip -Algorithm SHA256`，将输出的 Hash 与清单第一列逐字比对，字母大小写不影响结果。 |
| macOS | `shasum -a 256 -c SHA256SUMS-1.8.0.txt` |
| Linux | `sha256sum -c SHA256SUMS-1.8.0.txt` |

## 开始、停止与再次启动

1. 安装 Node.js 24，在**有 `package.json` 的目录**打开终端，运行 `node --version` 确认是 v24。
2. 运行 `npm start`，等终端显示监听地址，打开 <http://127.0.0.1:3000>。Windows 若限制运行 `npm.ps1`，直接输入 `npm.cmd start`。
3. 按 Ctrl+C 停止。用同一目录再次启动，账号和日程仍在 `data/rendeloom.sqlite`。不要将数据库或备份放在 `public/` 下，也不要提交到版本库。
4. 开发界面时，`npm run dev` 默认使用内存数据，退出后清空。要保留测试数据，使用 `npm start`。

**3000 端口已被占用？** Windows PowerShell 使用 `$env:PORT='3030'; npm.cmd start`；macOS/Linux 使用 `PORT=3030 npm start`，然后打开 <http://127.0.0.1:3030>。Windows 的端口设置保留在当前终端，关掉窗口或运行 `Remove-Item Env:PORT` 即可恢复默认。常规本地开发保持回环地址；跨设备共享请使用 HTTPS 部署。

## 修改后检查什么

从项目目录运行 `npm test` 检查业务逻辑，`npm run release:source` 生成具名源码归档，`npm run build` 构建 Worker。浏览器测试单独安装 Playwright 和 Chromium，具体命令见[浏览器检查](../.github/workflows/browser.yml)。

## 更新前留下能恢复的副本

先用 `npm run backup -- <新备份文件路径>` 创建在线快照，再用 `npm run verify:backup -- <备份文件路径>` 校验。命令中的路径替换为自己的文件名；上级目录须已存在，文件名必须尚未使用。运行实例若指定了 `DATABASE_PATH`，备份时请设置为同一个数据库。对于 D1，应使用部署平台的备份功能。

先把快照复制进**新的私人目录**，从新版本项目用 `DATABASE_PATH` 指向这份副本并换一个端口启动。打开 `/healthz`，再核对一个已知的邀约或预约是否仍然存在。正式切换前保留旧版本及其对应快照。[完整恢复与回滚步骤](DEPLOYMENT.md#back-up-upgrade-and-restore-sqlite)

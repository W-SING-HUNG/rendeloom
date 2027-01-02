# RendeLoom

**多人约时间，也能开放个人预约。** 发起人选几个时段，把同一条链接发给大家。每个人按自己的时区回应，发起人看清谁能到场，再定下时间。访客无需注册。

[在线体验](https://rendeloom.aurora-starl-7757.chatgpt.site/demo?lang=zh) · [下载正式版](https://github.com/W-SING-HUNG/rendeloom/releases/latest) · [使用指南](https://rendeloom.aurora-starl-7757.chatgpt.site/guide) · [English](README.en.md)

<picture>
  <source media="(max-width: 1080px)" srcset="docs/readme/group-poll-zh-narrow.webp">
  <img src="docs/readme/group-poll-zh-wide.webp" alt="陶艺小聚的实际时段汇总：四位朋友都能在上海时间周六 14:00 到场，另外两个时段有人待定或不方便。">
</picture>

## 从邀请到定档

1. **发起邀约。** 填上活动与候选时间，分享链接。跨时区的小组可以先对照各地工作时段，再发出邀请。
2. **各自回应。** 参与者标出「可以」「待定」或「不方便」。尚未回应的人不会被当作缺席。在自己的设备上对照 `.ics` 日历，文件内容不会上传。
3. **选定时间。** 发起人可以指定必要成员，优先避开他们的冲突。例如周六人更多，但领读人只有周日能来，读书会就可以选周日。确认后，大家从原邀请链接下载日历。

## 不止一次见面

- **一组活动。** 为 2–5 场见面一起收集时间，在不重叠的组合中比较每个人能参加几场。
- **对外预约。** 设置每周可用时间、日期例外和预约前后的留白。来宾自选时段，用私人链接改期或取消；已确认的日程会占用相应时间。
- **团队日程。** 在共享空间分配角色、整理邀约。个人日历可同时查看预约、已定活动和私人忙时，也可向日历应用提供只读忙闲订阅。

[查看手机、平板与电脑上的实际界面 →](docs/SCREENSHOTS.md)

## 在本机运行

安装 [Node.js 24](https://nodejs.org/en/download)，在终端运行：

```sh
git clone https://github.com/W-SING-HUNG/rendeloom.git
cd rendeloom
npm start
```

打开 **<http://127.0.0.1:3000>**。首次启动会自动创建 SQLite 数据库，无需安装运行时依赖。按 `Ctrl+C` 停止，再次启动后账号和日程仍在。

也可以从[正式发行页](https://github.com/W-SING-HUNG/rendeloom/releases/latest)下载并解压源码包，在含 `package.json` 的目录运行 `npm start`。下载校验、Windows 启动方式与端口设置见[本地开发手册](docs/LOCAL_DEVELOPMENT.md)。

## 自行部署与维护

| 你要做什么 | 从这里开始 |
| --- | --- |
| 部署到自己的服务器 | [Docker 与 SQLite：HTTPS、数据卷、备份和恢复](docs/DEPLOYMENT.md) |
| 使用 Cloudflare | [Workers 与 D1：配置、迁移与部署](docs/WORKERS.md) |
| 升级已有实例 | [版本变化](docs/CHANGELOG.md) · [升级前检查与回滚](docs/LOCAL_DEVELOPMENT.md) |
| 修改或贡献代码 | [贡献指南](CONTRIBUTING.md) · [本地测试](docs/LOCAL_DEVELOPMENT.md) · [社区准则](CODE_OF_CONDUCT.md) |

[设计与无障碍](docs/DESIGN.md) · [交互动效](docs/MOTION.md) · [预约规则与接口](docs/BOOKING.md) · [时区规则](docs/TIME-ZONES.md) · [安全问题私下报告](SECURITY.md)

## 许可

[MIT](LICENSE) · Copyright © 2026 W-SING-HUNG。可自行部署、修改和商用。第三方许可：[Motion Mini](public/vendor/LICENSE-motion-mini.txt)、[SecLists 公共口令数据](docs/password-list-license.txt)。

# RendeLoom

[English](README.en.md) · [English user guide](docs/USER_GUIDE.en.md)

**一起，找个好时间。** 发起人给大家一条链接，参与者按各自时区标出空闲。RendeLoom 把可行时间排在一起，显示哪些必要成员能到场；选定后，每个人都能把安排加入自己的日历。个人预约和多人邀约共用一份日程，已占用的时间不再开放预约。

[在线演示（1.7.2），无需注册](https://rendeloom.aurora-starl-7757.chatgpt.site/demo?lang=zh) · [使用指南](https://rendeloom.aurora-starl-7757.chatgpt.site/guide) · [查看源码](https://github.com/W-SING-HUNG/rendeloom) · [正式发行包](https://github.com/W-SING-HUNG/rendeloom/releases/latest)

![RendeLoom — 多人邀约与个人预约](docs/cover.svg)

## 在自己的电脑上运行

装好 [Node.js 24](https://nodejs.org/en/download) 后，下载并解压[当前主分支源码 ZIP](https://github.com/W-SING-HUNG/rendeloom/archive/refs/heads/main.zip)，即可使用本页介绍的功能。需要固定的发行版本时，从[正式发行页](https://github.com/W-SING-HUNG/rendeloom/releases/latest)下载同一版本的具名 ZIP 和校验清单。在含有 `package.json` 的目录运行：

```sh
npm start
```

打开 [http://127.0.0.1:3000](http://127.0.0.1:3000)。首次启动会建立本地 SQLite 数据库，无需额外服务或单独安装依赖。按 **Ctrl+C** 停止，重新启动后仍可使用原有账号和日程。[下载校验、换端口与本地维护](docs/LOCAL_DEVELOPMENT.md) · [用 Docker 部署](docs/DEPLOYMENT.md) · [Workers + D1 从零部署](docs/WORKERS.md)

## 产品界面

以下为真实运行界面，所有活动、成员与预约均使用虚构示例数据。

![RendeLoom 首页，展示免登录的三态多人时间意向示例](docs/screenshots/home.png)

<details>
<summary>查看团队空间与统一日历</summary>

![团队空间中可区分当前和归档活动、查看系列计划并管理成员角色](docs/screenshots/workspace.png)

![统一月历中同一天展示普通邀约、个人预约、私人忙时和系列活动](docs/screenshots/calendar.png)

</details>

[390px 移动端日历截图](docs/screenshots/calendar-mobile.png) · [English 首页](docs/screenshots/home-en.png) · [English 邀约结果](docs/screenshots/poll-en.png)

[390px 手机预约 · 选择日期](docs/screenshots/booking-mobile-date.png) · [直接前往日期](docs/screenshots/booking-date-jump-mobile-zh.png) · [选择时间](docs/screenshots/booking-mobile-select.png) · [确认资料](docs/screenshots/booking-mobile-confirm.png)

[手机紧凑回应](docs/screenshots/vote-mobile.png) · [手机可用时间编辑](docs/screenshots/availability-mobile.png) · [平板恢复未保存的可用时间](docs/screenshots/availability-draft-tablet-zh.png) · [平板恢复预约链接设置](docs/screenshots/booking-link-draft-tablet-zh.png) · [手机邀约工作台](docs/screenshots/dashboard-mobile.png)

[手机生成私人回应转移链接](docs/screenshots/response-transfer-mobile-zh.webp) · [电脑确认接收](docs/screenshots/response-transfer-desktop-zh.webp)

[手机邀约候选日历核对](docs/screenshots/calendar-check-poll-mobile-zh.webp) · [电脑版系列可安排场次核对](docs/screenshots/calendar-check-series-desktop-zh.webp) · [参与者核对站内日程](docs/screenshots/participant-calendar-mobile-zh.png) · [折叠已回应时段的冲突定位](docs/screenshots/participant-calendar-earlier-overlaps-tablet-zh.png)

[手机跨时区对照](docs/screenshots/zone-comparison-mobile-zh.png) · [长回应快速前往保存](docs/screenshots/long-response-progress-mobile-zh.png) · [近期预约管理](docs/screenshots/booking-records-mobile-zh.png)

[手机按来宾查找预约](docs/screenshots/booking-search-mobile-zh.png) · [确认团队成员角色](docs/screenshots/team-role-confirmation-mobile-zh.png) · [电脑选择系列日历场次](docs/screenshots/series-calendar-selection-desktop-zh.png) · [手机预约统计与导出](docs/screenshots/booking-report-mobile-zh.png) · [平板按类型查看预约统计](docs/screenshots/booking-report-types-tablet-zh.png)

[平板查找共同工作时段（英文）](docs/screenshots/shared-working-hours-tablet-en.png) · [平板查看系列场次重叠](docs/screenshots/series-selection-conflicts-tablet-zh.png)

[电脑版批量选择日期与开始时间](docs/screenshots/candidate-batch-desktop-zh.webp) · [手机按日期查看完整候选](docs/screenshots/candidate-summary-mobile-zh.webp)

同一网站适配手机、平板横竖屏及电脑。平板竖屏使用紧凑工作台导航，宽屏保留侧栏，触控与旋转布局保留正在填写的安排。 手机预约依次选择日期、可预约小时中的具体时刻，再确认资料。预约或改期时，点击日期范围即可直接前往指定日期，也可逐周浏览。时段只来自实际可用时间，返回更改会保留原输入；键盘浏览日期时，当前焦点完整可见。长候选回应使用紧凑的三态选择列表。每周时间和日期例外独立编辑、统一保存，同一标签页内切换功能或语言后可继续未保存的编辑。预约链接也可在同一标签页中往返继续编辑。邀约和系列保留搜索及筛选条件，并定位原活动；团队保留归档查看范围。日历可以直接查看选定日程，低频设置按需展开。

[834×1194 平板竖屏日历](docs/screenshots/tablet-portrait.png) · [1180×820 平板横屏团队空间](docs/screenshots/tablet-landscape.png)

## 从邀约到定档

1. **发起。** 注册账号，记录恢复码。填写活动名、时区、时长和候选时间，选择多个日期和开始时间时可批量添加，长候选清单按日期查看并逐项编辑。通过「对照时区」查看其他地区当天的当地时间及自行设定的工作时段，按所选间隔查找全程符合各地工作时段的开始时间，再选择合适的时间加入候选。直接核对自己日历中的已有安排；也可以附上地点和说明。
2. **回应。** 将邀约链接发给大家。访客不用注册，只需填写称呼，逐项选择「可以」「待定」或「不方便」。候选较多时，可一次填好尚未回应的时段，再单独调整；也可逐项填写，通过进度区定位到首个未选时段或保存按钮。回应征集开放时，在当前持有回应的浏览器打开链接即可修改或撤回。需要换设备时，可使用限时一次性私人链接转移已有回应，不必重新填写。
3. **比较。** 发起人可将已回应的人标为必要成员。例如读书会的领读人周六无法出席，即使周六人数更多，能让领读人到场的周日也会优先。未回应不计作缺席。
4. **定档。** 发起人确认候选时间。所有收到链接的人可以查看结果并下载 `.ics` 日历文件。若活动改期，重新开放并确认后，在原链接下载新的日历文件。

访客只看汇总和自己的回应。已登录的参与者可主动「核对站内日程」，在候选时间旁查看与本人 RendeLoom 日程的重叠标记，标记不向其他人展示，也不改变回应。折叠的已回应时段若有冲突，摘要会显示数量，可主动定位查看。无需登录也可在「对照我的日历」中选择自己的 `.ics` 文件；文件在本机读取，不会上传到服务器，你仍可自行选择意向。

## 从一次见面到持续协作

| 场景 | 功能 |
| --- | --- |
| 固定小组 | 创建团队空间，发邀请链接，分配所有者、编辑者和查看者角色。所有者核对成员及权限影响后确认更改，共享空间活动管理。 |
| 确认候选前 | 根据本人日历核对现有安排，预约前后留白、已定活动和私人忙时段均参与检查；系列同时显示可安排场次数。 |
| 调整邀约 | 发出后可在原链接补充或撤回尚未开始的候选时间，已有回应不丢失；新增时段由参与者补充选择。 |
| 跨设备继续 | 使用 15 分钟有效的私人一次性链接，把已有回应与编辑权限转移到另一设备，不会重复统计或覆盖其他回应。 |
| 重复组织 | 设置回应截止、暂停或恢复回应；归档只整理工作台，原链接和定档日历不变。复制活动到新日期，生成全新链接，不带旧回应及凭据。 |
| 多次活动 | 一次征集 2–5 场活动的安排；从 3–18 个候选时间里找出互不重叠的组合。先减少必要成员缺席与不确定，再尽量照顾参加机会最少的人。组织者可自行调整选中场次，界面即时标出重叠并保留原选择；参与者可在原链接选择自己要加入日历的场次，也可下载全部。 |
| 长期可用时间 | 按周设置可用时段，也可为一段日期设置休假或临时营业时间；添加单次或每周重复的私人忙时段，标题仅本人可见。预约类型设置时长、间隔、前后留白、提前量、开放天数和每日上限。 |
| 对外预约 | 将预约链接发给来宾，对方选时间、填称呼及联系方式后即可预约。各预约类型之间共享已占用时间；个人预约、预约前后留白与本人创建且已定档的单次及系列活动互相防止时间重叠。来宾保存确认后的私人管理链接，用它查询、改期、取消及下载日历。 |

个人月历把自己创建并已确定的单次邀约、系列场次、确认预约和私人忙时段排在一起，可选择显示时区并按月或按日下载日历。账户设置可更新称呼、管理登录会话、更换恢复码并导出自己的账户资料。有相关操作权限的登录用户可以在站内通知中查看活动与预约变化。

团队邀请一人一条，有效期七天。把链接直接发给受邀者，对方登录确认后即可加入。加入团队不自动成为个人日程。

可在日历中创建私人只读订阅链接，将服务内已定安排提供给外部日历应用定期读取。默认只展示忙闲；若选择详细模式，也不会传出私人忙时段标题或来宾联系方式。外部日历通过文件对照、下载或主动读取该订阅，不会向网站写入日程。

发起人的预约记录优先显示近期和进行中的会面，可切换到历史、已取消或全部，并按预约类型（包括保留历史的归档类型）及所显示时区的开始日期筛选。可按来宾姓名或联系方式搜索所选范围内的全部预约，无须逐页翻找；选“全部”可跨状态查找。来宾、邀约和系列标题的搜索均识别规范等价的组合字符。在「统计」查看当前筛选下全部预约数量和已确认时长，按预约类型查找或分页查看明细，并下载本次统计的全部类型 CSV，不包含来宾资料。来宾用私人管理链接查看与操作；需要改期时，选择新的可用时间，成功前原预约保持不变。发起人可清除已结束或取消的预约中的来宾个人资料。

## 常用入口

试填示例无需账号。要发起自己的活动，请注册并把恢复码保存在私人密码管理器中；忘记密码时使用恢复码找回账号。

| 地址 | 用途 |
| --- | --- |
| `/demo` | 试填一份邀约，或用内置示例日历体验冲突对照 |
| `/guide` | 查看回应、排序、预约及日历的使用说明（英文版 /en/guide） |
| `/new` | 发起自己的邀约 |
| `/dashboard` | 查看个人及团队的多人邀约 |
| `/workspaces` | 创建空间、邀请成员并管理团队活动 |
| `/series` | 发起或查看多场活动的系列计划 |
| `/availability` | 设置个人每周可用时间和日期例外 |
| `/appointment-types` | 配置并分享预约链接 |
| `/bookings` | 查看、改期及管理预约记录 |
| `/busy` | 设置仅自己可见的私人忙时段 |
| `/inbox` | 查看与自己权限相关的站内通知 |
| `/calendar` | 在月历中查看及下载已确定的个人日程 |
| `/account` | 管理账户 |
| `/healthz` | 所有当前业务所需数据库表均可查询时返回健康状态 |

## 用 Docker 部署

```sh
docker compose up -d --build
```

本地访问 `http://localhost:3000`。公开部署时设置 `PUBLIC_ORIGIN` 为实际的 HTTPS 地址，并让反向代理转发到服务。数据保存在独立卷内。具体配置、数据库备份和恢复见[部署指南](docs/DEPLOYMENT.md)。若选择 Cloudflare，可按 [Workers + D1 部署指南](docs/WORKERS.md)先运行独立的本地数据库和 Worker，再部署自己的云端实例。

独立部署的 SQLite 可使用内置在线备份与只读验证命令：

```sh
DATABASE_PATH=/srv/rendeloom/main.sqlite npm run backup -- /srv/backups/rendeloom-new.sqlite
npm run verify:backup -- /srv/backups/rendeloom-new.sqlite
```

备份目标使用已存在的私有目录和新文件名。升级前从目标版本运行 `npm run --silent preflight:upgrade -- /srv/backups/rendeloom-new.sqlite`，只读核对数据库与目标结构：退出码 0 表示结构就绪，2 表示仍有明确的迁移，1 表示检查未通过。先在独立副本上演练，详情见部署指南。D1 的备份与恢复使用其部署平台提供的功能。

本地 SQLite 可先查看过期技术记录，再明确执行清理：

```sh
DATABASE_PATH=/srv/rendeloom/main.sqlite npm run maintenance -- --dry-run
DATABASE_PATH=/srv/rendeloom/main.sqlite npm run maintenance -- --apply
```

维护命令只清理过期或失效的会话、限流记录、团队邀请、回应转移凭据和站内通知，不删除活动、预约、账号、回应或个人日程。

## 构建与测试

```sh
npm test
npm run release:source
npm run build
```

网页、图标和字体不依赖外部 CDN。Node 服务和 Workers 部署共用同一套业务逻辑与数据库迁移。候选时间以 UTC 保存，各参与者通过浏览器时区查看。确定时间、删除邀约等管理操作由服务器核验发起人身份；邀约链接本身不授予管理权限。

## 参与项目

- [版本说明](docs/CHANGELOG.md)：版本变化和升级步骤。
- [设计与无障碍](docs/DESIGN.md)：控件、可读性、布局及响应式设计依据。
- [动效系统](docs/MOTION.md)：高频操作使用浏览器原生动效，重要状态采用固定版本、本地托管的 Motion Mini；支持减少动态效果，无需外部 CDN。
- [贡献指南](CONTRIBUTING.md)：本地开发、问题反馈和回归检查。
- [安全问题报告](SECURITY.md)、[安全说明](docs/SECURITY.md)：私下反馈、账户、访客链接及公开部署设置。
- [社区准则](CODE_OF_CONDUCT.md)。

## 开源许可

RendeLoom 以 [MIT 许可证](LICENSE) 发布，支持个人使用、商用和自行部署。第三方归属：[Motion Mini](public/vendor/LICENSE-motion-mini.txt)、[SecLists 公共口令数据](docs/password-list-license.txt)。

Copyright © 2026 W-SING-HUNG.

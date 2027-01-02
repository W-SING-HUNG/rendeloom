# 版本说明 / Release notes

## 1.25.1

- 对照本地日历文件时，夏令时回拨造成的两个同名钟点现在显示各自的 UTC 时差，与邀约选票一致。
- 仓库首页用真实示例展示多人投票结果，分开整理在线体验、安装和维护入口。容器中可直接查阅随软件提供的第三方许可。
- 发行包同时提供完整源码与带启动工具的开发包，两者各有可核对的 SHA-256。由 1.25.0 升级无需新增数据库迁移。

### English

- When checking a local calendar file, repeated times during a clock change now show their UTC offsets, matching the choices on the ballot.
- The project homepage shows a real poll example and separates the demo, installation and maintenance paths. Third-party notices are directly readable inside the container.
- Each release kit provides a named source archive and a development archive with desktop launchers, each with its own SHA-256 checksum. No new database migration is required from 1.25.0.

## 1.25.0

- 设置每周可约时间时，可将一天的一个或多个时段复制到选定的星期，预览替换内容并撤销。保存后才影响预约，单独设置的日期不变。
- 夏令时结束、钟表回拨时，邀约中的两个同名钟点会标明各自的时差。回应、比较推荐、确认安排和查看已保存的选择时，都能辨认具体是哪一次。
- 新建团队邀请时，如果读取列表中断，可在当前页面重新核对并复制仍有效的链接。撤销成功后，该邀请会从列表移除。
- 日历应用只检查订阅是否可读取时，服务确认容量和权限，不再读取每条日程的详情。正常下载的日历内容保持不变。
- 本地开发可用一条命令运行项目的浏览器检查，也可以只运行指定组；每项结果和日志单独保存。从 1.24.0 升级无需数据库迁移。

### English

- Copy a day’s working hours, including split shifts, to selected weekdays. Preview which schedules will change and undo the copy before saving. Date-specific hours are unchanged.
- Invitations show the UTC offset when a local time occurs twice during a clock change. Participants and organizers can tell the two occurrences apart when responding, comparing results, confirming a time or reviewing saved choices.
- If the list fails to load after you create a team invitation, you can check it again on the same page and copy the link if it is still active. Revoking an invitation removes it from the list.
- Calendar subscription checks can confirm availability and capacity without loading the details of every event. Downloaded calendar files retain the same content.
- Run the project's browser checks locally with one command, or select a workflow group, with results and logs for each check. No database migration is needed when upgrading from 1.24.0.

## 1.24.0

- 「我的邀约」「系列」和团队活动使用统一的列表层级、状态、搜索与筛选界面，在手机和平板上减少重复信息占用的空间。
- 候选时段较多的单次邀约可按照推荐或日期浏览结果、直接跳转查看推荐时间，也可切换为全部时段。排序依据、全部回应与定时操作保持不变。
- 移除私人忙时段后更新当前列表并恢复可操作的键盘焦点。网络中断时可核对实际移除状态；已确认的移除不会因为额外一次读取失败而退回旧显示。
- 简短的操作确认对话框将标题和说明关联，便于通过辅助技术理解操作内容。
- 预约和改期遇到已占用时段时，先刷新实际可用时间再选择；暂时断网时不会将旧时段显示为可约，保留已经填写的资料。
- 登录、创建账户和找回密码提交期间保留实际发送的字段内容，显示相应等待状态；失败后可继续编辑并重试。
- 自托管 Node 服务对公开 JavaScript 与 CSS 支持 Brotli 和 gzip 协商，以减少首次访问的传输体积。API、HTML 和下载归档不通过此机制压缩。从 1.23.0 升级无需数据库迁移。

### English

- Group-poll, series and team activity lists use a consistent hierarchy, status vocabulary, search and filter controls, with less repeated space on phones and tablets.
- Browse large poll results by recommendation or date, jump to the recommended time, or choose to see all candidates. Ranking rules, complete responses and finalization are unchanged.
- Removing a private busy block updates the list and returns keyboard focus to a useful action. If a connection is interrupted, the current removal status can be checked before retrying.
- Simple confirmation dialogs associate their accessible name and description, improving context for assistive technology.
- Booking and rescheduling conflicts refresh availability before another time can be selected. An interrupted connection cannot offer an outdated slot as available, and entered details are retained.
- Sign-in, registration and account recovery keep the submitted values visible while the request is pending, display an operation-specific status and restore editing after failure.
- The self-hosted Node adapter negotiates Brotli and gzip for public JavaScript and CSS to reduce initial transfer size. APIs, HTML and downloadable archives are not compressed by this mechanism. No database migration is needed when upgrading from 1.23.0.

## 1.23.0

- 预约链接、个人日程与日历导出共用同一套时区规则。以哈瓦那为例，2027 年 1 月 15 日当地上午 9 点的预约对应 UTC 13:00，在上海显示为晚上 9 点。已确认预约的实际时刻不变。[时区数据和维护方法](TIME-ZONES.md)
- 站内通知可以只看未读，也可以将已读消息重新标为未读，留待稍后处理。较早的未读消息不必先翻过几页已读通知才能找到。
- 在个人日历逐天查看跨日安排时，可分清哪天开始、哪天覆盖全天、哪天结束；夏令时回拨产生两个同名钟点时，分别显示其时差。
- 团队、邀约和系列列表从当前账号拥有或加入的团队读取，不必扫描其他账号的所有活动。查看权限和排序不变。从 1.22.1 升级无需数据库迁移。

### English

- Booking links, calendar views and exports use the same time-zone rules. A 9:00 am appointment in Havana on January 15, 2027 is 13:00 UTC and 9:00 pm in Shanghai. Existing confirmed appointments keep their original instant. [Time-zone data and maintenance](TIME-ZONES.md)
- Filter notifications to see unread updates, including older ones, or mark a message as unread to return to it later.
- The daily agenda distinguishes the start, full days and end of a multi-day event. When an event crosses a clock change, its offsets distinguish otherwise identical local times.
- Workspace, group-poll and series lists use the account's own records and team memberships rather than scanning unrelated accounts' activities. Permissions and sort order are unchanged. No database migration is needed when upgrading from 1.22.1.

## 1.22.1

- 维护版本：补充 [Cloudflare Workers + D1 双语部署指南](WORKERS.md)，从新建本地数据库、应用迁移、启动及发布前检查，到正式部署和已有数据库的升级与恢复。产品功能及数据库结构不变，从 1.22.0 升级无需迁移。

### English

- Maintenance release: the new [bilingual Workers + D1 deployment guide](WORKERS.en.md) explains fresh local database setup, migrations, startup and package checks, followed by cloud deployment and existing database upgrades and recovery. Application functionality and database schema are unchanged; upgrading from 1.22.0 requires no migration.

## 1.22.0

- 新建或编辑预约链接时，在同一标签页内查看可用时间、预约记录或切换语言后，可返回继续未保存的编辑。其他页面更新时，可保留当前输入并重新读取最新设置。在支持 Web Crypto 摘要功能的浏览器中，重复提交尚未收到结果的同一创建操作可找回原预约链接。
- 从邀约和系列详情返回时，保留搜索词与筛选条件，并定位仍在筛选结果中的原活动；团队空间也保留当前或归档的查看范围。返回时重新读取当前权限内的实际记录。使用键盘返回列表或重试读取时，完整显示恢复位置的焦点。
- 账户资料导出只纳入本次文件已列出的预约类型所对应的预约。导出期间新建的预约类型及相应预约可以在下一次导出查看，原有资料格式和隐私设置不变。导出账户资料、检查已有预约、查看预约详情或下载日历时，连接中断后可直接重试。从 1.21.0 升级无需迁移数据库。

### English

- Continue unsaved booking-link edits after visiting Availability or booking records, or switching languages in the same tab. Review updated settings if another page edits the link. In browsers with Web Crypto digest support, explicitly retrying the same creation operation after an interrupted response can recover the original link.
- Returning from an invitation or series restores the search and filters, and returns focus to the prior activity if it is still in the results. Team spaces remember whether you were viewing current or archived activities. Each return reads the latest records available to your account. Returning to the list or retrying a read with the keyboard shows a complete focus outline at the restored location.
- An account data export includes bookings for the appointment types listed within that file. Create a fresh export to include newer types and their bookings; the data format and privacy boundaries are unchanged. Interrupted account exports, receipt lookups, private booking details and calendar downloads can be retried directly. Upgrading from 1.21.0 requires no database migration.

## 1.21.0

- 在同一标签页内切换站内功能或语言后，返回可用时间可以继续未保存的编辑，包括日期范围、撤销选项和正在填写的日期。保存后生效；其他设备已更新时，保留当前编辑并提示重新加载最新设置。
- 使用键盘浏览预约或改期日期时，横向日期列表会完整显示当前焦点，原选中日期保持不变。确认选择才会更改日期。
- 搜索预约来宾、邀约和系列标题时，不同输入法或复制产生的规范等价字符可以找到相同内容。例如，同一个带重音的字母使用组合字符输入时仍可匹配；不同的重音继续区分。
- 自托管 SQLite 多个进程同时启动遇到临时日志锁时，在现有等待期限内重试连接初始化；持续锁定仍返回相应错误，迁移与业务写入的事务机制保持不变。从 1.20.0 升级无需迁移数据库。

### English

- Continue unsaved availability edits after switching tools or languages within the same tab, including date-range changes, undo and the date being edited. Changes take effect on save. If another device updates the schedule, your unsaved edits remain visible and you are prompted to reload the latest settings before saving.
- When navigating booking or rescheduling dates by keyboard, the horizontal date list keeps the focused date fully visible without changing the selection. Activate a date to choose it.
- Guest, invitation and series searches match canonically equivalent text from different keyboards or pasted characters, such as the same accented letter entered with a combining mark. Distinct accents still matter.
- Self-hosted SQLite retries connection initialization within the existing lock budget when simultaneous startups encounter a temporary journal lock. Persistent locks report a database error; migration and application-write transactions retain their existing behavior. Upgrading from 1.20.0 requires no database migration.

## 1.20.0

- 预约和改期时，点击当前日期范围，选择发起人预约时区中的指定日期即可直接查看当天的可用时间，也可继续逐周浏览。当天没有可约时段时仍保留所选日期；连接中断后可重试，并保留已填写的资料。改期在确认新时间后生效，原预约仍沿用同一管理链接及日历标识。从 1.19.1 升级无需迁移数据库。

### English

- When booking or rescheduling, select the displayed date range to go directly to a chosen date in the host’s booking time zone, or continue to browse week by week. Empty days stay selected, and interrupted availability requests can be retried without losing entered details. A reschedule takes effect after confirming the new time, retaining the same management link and calendar identity. Upgrading from 1.19.1 requires no database migration.

## 1.19.1

- 维护版本：将候选修订和过期检查与其余日程浏览器检查分为两个独立运行的任务，保留原有检查及时间限制，两个任务均通过才完成日程验证。产品功能及数据库结构不变，从 1.19.0 升级无需迁移。

### English

- Maintenance release: candidate revision and expiry checks run independently of the remaining scheduling browser checks, retaining the existing checks and time limits. Both tasks must pass for scheduling verification to succeed. Application functionality and database schema are unchanged; upgrading from 1.19.0 requires no migration.

## 1.19.0

- 已登录的参与者在回应单次邀约或系列计划时，可主动「核对站内日程」。与本人 RendeLoom 日程重叠的候选时间会单独标记，折叠的已回应时段也显示冲突数量并可主动定位查看；结果不会改变已选意向或向其他参与者展示。原免登录回应和本地日历文件核对仍可正常使用。从 1.18.0 升级无需迁移数据库。

### English

- Signed-in participants can choose Check my RendeLoom calendar when responding to a group invitation or series. Overlaps with their own stored commitments are marked privately, including an overlap count and review shortcut for collapsed earlier answers, without changing their response choices or showing the comparison to other participants. Guest voting and local calendar-file checks remain available without an account. Upgrading from 1.18.0 requires no database migration.

## 1.18.0

- 系列定档时直接检查已选场次是否重叠，标明冲突时段并给出定位操作。只在场次数量与时间均符合安排时启用确认；相邻的场次可以选择，现有选择不会自动被删掉。
- 预约统计支持「汇总」和「按预约类型」两种查看方式。类型明细可查找、分页，始终使用本次统计的同一份数据；下载的 CSV 包含全部预约类型，不受当前明细页或查找条件影响。
- 自托管 SQLite 新增只读升级预检，区分目标数据库结构已就绪、完整旧结构仍需迁移，以及检查未通过三种结果，列出待执行的准确迁移文件。从 1.17.0 升级无需迁移数据库。

### English

- When choosing dates for a series, overlapping selected sessions are identified immediately, with a shortcut to review the conflicting times. Confirmation is available only when the selection has the required number of non-overlapping available times. Adjacent sessions are allowed, and other selections remain unchanged.
- Booking reports offer Overview and By type views. Search and page through type details within the same report snapshot; the CSV continues to include every type in that report, regardless of the local type search or current page.
- Self-hosted SQLite installations have a read-only upgrade preflight that distinguishes a ready target schema, a supported earlier schema with the exact pending migrations, and a rejected check. Upgrading from 1.17.0 requires no database migration.

## 1.17.0

- 发起邀约时，在「对照时区」按所选日期、开始间隔、活动时长及各地区设定的工作日和时段，查找全程都符合工作时段的开始时间。可查看所有匹配的开始时间逐个对照，再明确添加到候选。
- 预约记录可打开「统计」，查看符合当前已应用筛选的全部预约数量、各状态数量及已确认时长，不受当前分页限制。可下载按预约类型汇总的 CSV；来宾姓名、联系方式、备注及搜索词不进入文件。
- 多场系列的推荐计算减少重复读取和逐组合统计，仍按完全相同的必要成员优先、公平性、总出席及等分规则选择组合。
- 系列日历的手机界面使用更紧凑的提示和操作文字。从 1.16.0 升级无需迁移数据库。

### English

- When creating an invitation, compare time zones and find starts that keep the entire meeting within the regions’ chosen working hours. Use the selected date, start interval, duration and each region’s working days. Review matching times, then explicitly add a candidate.
- Open Report in booking records to review counts by status and confirmed booking time across all records matching the applied filters, regardless of pagination. Export a CSV grouped by booking type without guest names, contact details, notes or search terms.
- Multi-session recommendations avoid repeated reads and repeated counting of each combination while preserving the same required-attendee, fairness, attendance and tie-breaking rules.
- The mobile series calendar uses more compact guidance and action labels. Upgrading from 1.16.0 requires no database migration.

## 1.16.0

- 系列定档后，参与者可以选择要加入日历的场次，也可按本人保存的「可以」回应快捷选择。所选场次保留原日历标识和修订号；下载全部场次的方式不变。
- 团队空间的所有者更改成员角色前，会看到当前角色、目标角色及相应权限，确认后才生效。如果该角色已经由其他页面更改，先显示新的状态，再由所有者决定。
- 发起人可按来宾姓名或联系方式搜索预约记录。查找范围涵盖当前筛选条件下的全部记录，与预约状态、类型、日期及分页配合使用；已经清除的来宾资料不会参与查找。
- 自托管版本按需分块读取公开静态文件与源码下载。慢速下载不再需要为每位读者一次读入完整归档；缓存验证、文件内容及历史版本校验值保持不变。从 1.15.0 升级无需迁移数据库。

### English

- Once a series is confirmed, participants can select the sessions to add to their calendars or select the times they marked Yes. Selected sessions retain their existing calendar identities and revision numbers; downloading the entire schedule remains available.
- Team owners review a member’s current and proposed roles and their permissions before confirming a change. If another page has changed the role, review the latest state before making a new decision.
- Booking owners can search guest names or contact details throughout the records matching their selected status, type and dates, across pages. Erased guest details are excluded.
- Self-hosted installations stream public assets and source downloads in bounded blocks, instead of reading an entire archive for each slow reader. Cache validation, file contents and historical checksums are preserved. Upgrading from 1.15.0 requires no database migration.

## 1.15.0

- 发起多人邀约或系列计划时，可以对照最多八个地区的当地时间和自定义工作时段。考虑跨午夜、不同日期及夏令时的变化；合适的时间可直接加入候选。
- 较长的回应可定位到首个未选时段；全部选好后，可直接前往原保存按钮。
- 预约记录先显示近期及进行中的会面，并可切换到历史、已取消或全部。支持按预约类型和显示时区的开始日期筛选；查看详情后返回可继续原列表。
- 活动详情的候选时段共用一次对应时间范围的日程冲突查询，减少重复读取；确认时仍按最新安排核对。网站与服务共用当地时钟换时计算。从 1.14.0 升级无需迁移数据库。

### English

- Compare local meeting times and chosen working hours in up to eight regions when creating a group poll or series. The comparison handles overnight working hours, date differences and daylight saving changes. Add a suitable time directly to the candidates.
- On longer ballots, jump to the first unanswered time, or go directly to the existing save button once all choices are made.
- Booking records show upcoming and in-progress meetings first, with past, cancelled and all views. Filter by booking type and the local start date in the displayed time zone; return from a booking to the previous list.
- Event details check candidate conflicts against one relevant time-window read, reducing repeated work. Confirmation still checks the latest commitments. Browser and server share the local clock transition calculation. Upgrading from 1.14.0 requires no database migration.

## 1.14.0

- 设置假期或临时营业时间时，可以一次选择整段日期，也可以只选其中的工作日。应用前可预览变更；原有的单日安排默认保留。撤销最近一次批量设置，不会覆盖后来单独修改的日期。
- 重新加载预约规则时，页面会等待读取完成再开放编辑，避免慢网络下把刚保存的时间显示成旧值。
- 在手机和平板上展开工作台菜单时，正在阅读的内容保持原位。创建预约链接、编辑私人忙时段后，键盘焦点回到对应条目；尚未修改的表单可以直接关闭。
- 月历和预约共用当地日期边界的计算。自托管服务在数据库结构已是最新时启动，或用户打开通知列表时，其他进程可以继续写入。从 1.13.0 升级无需迁移数据库。

### English

- Set holiday closures or temporary opening hours for a date range, with the option to include only weekdays. Preview the changes and keep existing date-specific hours by default. Undoing a range leaves subsequent edits to individual dates intact.
- Reloading availability now waits for the latest hours before enabling edits, so a delayed response no longer puts outdated hours back on screen.
- On phones and tablets, opening the workspace menu keeps the page in place. After saving an appointment link or busy block, keyboard focus returns to its entry. Unchanged forms can be closed without a discard prompt.
- Calendars and booking availability share local date-boundary calculations. Other processes can continue writing while a self-hosted instance starts with an up-to-date schema or someone opens their notifications. No database migration is required when upgrading from 1.13.0.

## 1.13.0

- 首页用一次邀约的三个步骤说明如何约到共同时间；三种约时间方式仍可直接进入。登录、注册和找回账户共用紧凑的表单布局。
- 候选较多时，可以一次填写尚未作答的时段，再单独改动或撤销。保存回应时保留当次选择；网络中断后可以继续填写并重试。
- 使用指南可以直达某一章或一条常见问题。手机上的紧凑目录会跟随阅读，切换中英文后仍在原章节或原答案。
- 初次进入团队空间时，直接填写团队名称或加入已有空间。预约记录和通知简化空列表提示；预约只在确有更多记录时显示翻页。筛选或翻页遇到网络中断时，保留已显示的记录与当前操作，方便重试。
- 从 1.12.0 升级无需数据库迁移。

### English

- The home page shows how a group goes from proposing times to confirming a plan. All three scheduling options remain directly accessible. Sign-in, registration and recovery share a compact form layout.
- For longer ballots, fill the unanswered times in one step, change individual answers or undo the fill. Submitting keeps the selected answers together; if the connection fails, continue editing and try again.
- Link straight to a guide chapter or a specific FAQ answer. The mobile chapter menu follows the reader, and changing language keeps the current chapter or answer open.
- Create a first team or join an existing space from one view. Empty bookings and notifications have shorter messages, and booking pagination appears only when there is another page to visit. If a filter or page request fails, the existing records and retry control stay in place.
- Upgrading from 1.12.0 requires no database migration.

## 1.12.0

- 已登录页面的私人读取、保存、团队管理、账户设置和日历下载与打开页面时的账户一致。其他标签切换账户时，旧页面重新核对登录状态；不同账号的未提交内容不会写入新账户。
- 私人日历文件、账户导出、恢复码和新生成的私人订阅与团队邀请链接，在交付时再次核对账户。独立来宾凭据和公开活动链接继续使用原有权限，不因同浏览器的登录身份改变而被替换。
- 来宾预约的私人管理凭据独立验证；即使预约发起人在同一浏览器登录，错误或已撤销的来宾凭据也不能用于查看或修改预约。现代浏览器的账户登录与会话变更按顺序处理，原会话的注销响应不会清除后来建立的会话。本次升级无需新增数据库迁移。

### English

- Account-specific reads, saves, team management, settings and calendar downloads are bound to the account that opened the page. When another tab changes the signed-in account, the page verifies the session again instead of saving another account's unfinished entries.
- Private calendar files, account exports, recovery codes and newly generated private subscription and team invitation links check the account again before being delivered. Independent guest credentials and public event links keep their own access permissions when the signed-in account changes.
- Booking management using a private guest credential verifies that credential independently, including when the host is signed in to the same browser. An invalid or revoked guest credential cannot view or modify a booking. Cooperating browser tabs serialize account session changes, and ending an earlier session does not clear a later valid session. This release introduces no database migration.

## 1.11.0

- 新建邀约和系列计划时，可通过「批量添加」选择多个日期和开始时间，一次加入候选。保留或替换当前候选时会显示明确的数量；已发出的邀约支持批量补充候选，原有回应仍保留。
- 候选较多时，可按日期查看全部具体时间和日历冲突，并进入对应日期逐项编辑。最近一次批量添加可以撤销；无效、重复和超出数量限制的输入会在应用前明确提示。
- 在窄屏表单中使用键盘切换输入时，避免当前焦点被固定导航遮挡。本次升级无需新增数据库迁移。

### English

- Select multiple dates and start times together when creating a group poll or series. Review how many candidates will be added or replaced before applying the selection. Existing invitations support adding candidates in batches while keeping saved responses.
- Longer candidate lists can be summarized by date, including their exact times and calendar conflicts. Open a date to edit its original inputs. Undo the most recent batch operation; invalid or duplicate times and capacity limits are explained before applying the selection.
- Keyboard navigation in narrow candidate forms keeps the active field visible below the fixed navigation. This release introduces no database migration.

## 1.10.0

- 创建单次或系列邀约时，可以直接核对本人在 RendeLoom 日历里的已有安排，包括预约及前后留白、已定档活动和私人忙时段；本人编辑候选时间时也可使用。冲突标注与候选输入对应，组织者可调整或继续计划。最终确认仍按最新日程检查。
- 系列安排显示当前候选中最多有几场可以不与本人已有安排或其他所选场次重叠，便于发出邀请前补充合适的时间。
- 新建与候选调整表单核对打开表单时的登录账号，避免多标签切换账号后把未提交内容保存到其他账号。本次升级无需新增数据库迁移。

### English

- Check your RendeLoom calendar while creating group or series plans, or editing the candidates for a plan you created. Existing bookings and buffers, confirmed activities and private busy blocks are included. Conflicts are shown beside the relevant times; you can adjust or continue planning. Confirmation checks the current calendar again.
- Series plans show the maximum number of candidate sessions that fit without overlapping each other or the commitments currently recorded in your own calendar.
- Creating and editing candidate times checks the account that opened the form, preventing an unfinished plan from being saved to another account after a session change in a different tab. This release introduces no database migration.

## 1.9.0

- 单次和系列邀约支持私人回应转移。已保存的回应可通过 15 分钟有效的一次性链接转移到另一设备；不新增回应，原选择与必要成员标记保留。接收设备确认后，原浏览器不再持有编辑权限。取消接收可保留本机未提交的回应；不会覆盖另一份已保存的回应。旧版页面需要刷新后才能提交或撤回回应。
- 新建邀约及参与者回应在站内返回和切换界面语言时保留当前填写进度，成功保存、重新新建或切换账号后进入独立流程。
- 多人邀约、系列计划和团队名单在数据库有其他写入时仍能读取最近已提交的结果。会话活动时间更新不影响有效会话的正常访问，已过期或已撤销的会话仍失效。
- 自托管的启动、备份、构建和源码发布统一检查私有数据库路径与发布文件；识别误放的数据库或日志文件并保留原数据。

### English

- Transfer a saved group-poll or series response to another device using a private one-time link valid for 15 minutes. The response, choices and required-attendee flag stay intact. Confirming the transfer moves editing access to the receiving browser without replacing another saved response. Canceling the transfer keeps the receiving device’s unfinished response. Previously opened response forms ask participants to refresh before submitting or withdrawing.
- Drafts in creation and response forms survive in-app navigation and language changes. Successful saves, new forms and account changes begin separate flows.
- Group, series and team reads use committed snapshots during other database writes. Recent session activity metadata no longer interrupts valid access when the database is contended; expired and revoked sessions remain invalid.
- Self-hosted startup, backups, builds and source distributions validate private database paths and published files, preserving existing data if a database or journal is mistakenly placed among public artifacts.

## 1.8.0

- 邀约发出后，组织者可以补充未来的候选时间，也可以撤回尚未开始的候选。邀请链接、未撤回候选的回应和必要成员设置保持不变；撤回的候选保留历史。已确定的活动需要先重新开放。
- 参与者打开原邀请即可补选新增时间。新候选未被选择时显示「未回应」，不计入可以、待定或不方便。已经开始的时段保留原回应，不要求事后补答。已答完整的候选才参与推荐；结果明确区分真正合适的时段和仅供比较的排序结果。
- 候选调整与回应使用版本保护。旧页面无法覆盖更新后的候选；暂停、截止和已经结束的征集不因调整而自动开放。

### English

- Organizers can add future candidates and withdraw candidates that have not started. Invitation links, choices for unchanged times and required-attendee settings stay in place; withdrawn times remain in the event history. Reopen confirmed events before editing candidates.
- Guests use the original link to answer additional times. Unanswered candidates remain distinct from Yes, Maybe and No. Times that have started retain saved responses and never require a late answer. Only fully answered candidates enter recommendations; comparative rankings do not imply that everyone can attend.
- Candidate revision checks protect against conflicting edits and stale responses. Editing times does not silently reopen paused, ended or deadline-closed responses.

## 1.7.2

- 发起系列邀约时，重复、已过或因夏令时而不存在的候选时间，会在出错的输入框旁显示原因。删掉一个时段后，可以接着用键盘编辑下一项；如果候选时段不足以排出所需场次，页面会说明还需要改什么。
- 比对较大的本地日历时，不再对每条日程逐一检查所有候选。日历中靠后的撞期也能识别，日历内容仍只在设备上处理。
- 首页、登录和投票页只加载各自要用的脚本。快速切换页面时，稍后加载好的旧页面不会覆盖当前页面。
- 预约结束后，之前打开的页面也不能再取消这次预约；重新打开时仍能看到原来的确认记录。

### English

- Series polls show duplicate, past and skipped local times beside the field to change. Removing a choice keeps keyboard focus in the list. If too few sessions fit, the form explains what to adjust.
- Local calendar checks find overlaps near the end of large calendars without scanning every candidate for every event. Calendar contents stay on the device.
- The home, sign-in and voting pages load their own scripts on demand. Navigating away while a page loads keeps the newer page in view.
- A booking can no longer be cancelled from a stale page after the appointment has ended. Its confirmed record and calendar entry are preserved.

## 1.7.1

- 填写多人或系列邀约时，来宾可以切换中英文，继续修改原来的称呼和时段，不会提前提交。新德里在时区列表中只出现一次。
- 比对本地日历时，标为「空闲」的记录不再阻挡邀约；带独立结束时间或持续时长的重复日期只影响与它相交的候选时段。
- 再次打开页面时，浏览器可复用未变的脚本、样式和图片。账号与日程数据不参与这项缓存。
- 自托管的开发模式也能直接下载源码和校验文件。源码包和网站静态文件按发布清单生成。数据库备份命令拒绝把快照写入网站或构建输出目录。

### English

- Guests can switch languages in group and series polls without losing their name, choices or display time zone. Switching does not submit a response. New Delhi appears only once in the time-zone picker.
- Local calendar comparison recognizes free intervals regardless of the capitalization of their type and respects explicit periods on recurrence dates.
- Return visits reuse unchanged public scripts, styles and images. Account and scheduling data are excluded.
- Development mode prepares source downloads on first launch. Source archives and static assets are selected from the distribution manifest. Database backups cannot be written inside the web or build directories.

## 1.7.0

- **从首页开始**：切换多人邀约、系列计划或个人预约时，主操作和说明随之切换。手机上先看到大家重合的时段，需要时再展开每个人的回应。
- **直接跳到某一天**：点击月历标题，输入日期即可前往。Tab 一次进入或离开日期区；方向键按天或周移动，Page Up/Down 按月翻阅，配合 Shift 按年翻阅。
- **改正候选时间**：重复、已经过去或因时区换时而不存在的候选时间直接在对应输入处提示。删除一项后，键盘焦点留在相邻候选。
- **账户导出**：批量导出预约时，即使某项预约在导出期间改了时间，仍按原有预约身份导出一次。此次更新无需数据库迁移。
- **预约与自托管**：未设每日上限的预约无需额外统计当日预约数。SQLite 月历读取可在另一个连接写入时使用已提交的快照。旧版及本版的具名源码归档各有独立校验值；下载页可直接访问代码仓库与历史版本。

### English

- The homepage now follows the selected task: a group poll, a recurring series or a personal booking. The mobile example shows a shared time first, with individual responses one disclosure away.
- Select the month title to jump directly to a date. Tab enters or leaves the grid once, arrows move by day or week, and Page Up/Down moves by month. Hold Shift to move by year.
- Duplicate, past and nonexistent local candidate times are identified at the affected input. Removing a row leaves keyboard focus on an adjacent candidate.
- Rescheduling appointments during an account export no longer makes an existing booking appear twice or disappear between pages. No database migration is required.
- Booking pages without a daily limit avoid an unnecessary count query. Self-hosted calendar reads can use a committed SQLite snapshot while another connection is writing. Each release download keeps its own checksum; the download page links directly to the repository and release history.

## 1.6.1

- A focused sign-in, registration and recovery layout with responsive field widths, a single primary action and a shared availability illustration.
- Account email and password inputs have persistent labels, stable identifiers and browser autofill hints. Password recovery sits next to the password label.
- 登录、注册与找回账户共用响应式表单。密码旁可直接找回账户，邮箱与密码支持浏览器自动填充。

## 1.6.0

- **预约选择**：手机按日期、实际可约小时与具体时刻、确认资料组织任务。日期和时区信息集中显示，通常不重复写在每个时刻。密集的小时按需分页，保留所有可选的真实开始时间、跨日与重复小时语义。改期也使用同一选择模式，原预约在新时段确认成功前保持不变。
- **回应与查找**：多人邀约和系列计划采用更紧凑的三态回应，并保留每项完整含义、真实回应进度及持久回执；工作台搜索、空间和状态筛选集中，状态数量以实际记录为准。
- **规则与账户**：按星期或具体日期单独编辑可用时间，日期例外支持查询和分页，所有更改统一保存。预约的地点、说明和高级规则按需展开，输入保留；批量结束其他登录会话从会话栏目直接进入。
- **反馈与交互**：明确当前步骤和真实加载状态，使用随源码提供的 Motion Mini 协调选择和展开反馈，保持减少动效及失败回退。调整通知可见措辞和指南链接。已有预约凭据、确认、重复保护及恢复机制不变。

### English

- Compact booking follows three steps: date, actual available hour and exact time, then confirmation details. Shared date and time-zone context replaces repetitive labels. Dense hours are paginated when needed, with every actual start, overnight transition and repeated hour preserved. Rescheduling uses the same picker and retains the original reservation until the replacement succeeds.
- Group and series polls use more compact three-choice responses, preserving each choice, truthful progress and persistent receipts. Workspace search, state and space filters are grouped using actual record counts.
- Edit availability by weekday or individual date. Find and page through date exceptions, and save all changes together. Booking location, description and advanced rules are disclosed on demand without losing values. Bulk session revocation is accessible before the session list.
- Clear step and loading feedback, with the included Motion Mini for meaningful selection and disclosure transitions. Reduced motion and fallback remain supported. Notification language and guide links are refined. Booking credentials, confirmation, duplicate protection and recovery remain unchanged.

## 1.5.0

- **手机任务层级**：单次与系列新建将选填地点和说明按需展开，保留原字段、截止及候选设置。访客分享不抢占回应主流程，成功提交后可直接看到持久的已记录状态。系列汇总及团队成员、邀请提供清晰的页内入口。
- **预约**：紧凑屏分为选择时段、确认资料两阶段。所选日期与时间保留在确认页，允许更改日期或时刻并返回原选项，继续使用已输入的资料。窄屏候选采用保留完整文本与触控尺寸的双列，所有可用时间仍可选择。宽屏布局、预约凭据、重复保护及断网恢复不变。
- **日历**：选中日与真实日程数有明确入口，月历保留完整日期。订阅及日历操作按需展开，桌面继续并列展示月历与日程。
- **交互运动**：利用随源码提供的 Motion Mini 协调明确的菜单、展开、步骤和反馈转场；不延迟实际操作及焦点，支持实时减少动效与失败回退。
- **开源署名**：W-SING-HUNG；MIT 许可证及第三方版权声明随源码提供。

### English

- On compact screens, optional event location and description use on-demand disclosure while retaining the original fields, deadlines and candidate times. Guests can respond without sharing actions dominating the page. Successful responses bring their persistent confirmation into view; series results and team member or invitation sections have direct, contextual navigation.
- Booking time selection and confirmation are separate steps on compact screens. The selected time remains visible with the details, and guests can change it without losing their entered information. A compact two-column time grid retains every available slot, readable labels and touch targets. Wide-screen layout, booking credentials, duplicate protection and interrupted-request recovery remain unchanged.
- The calendar provides a direct selected-day overview with the actual event count. All dates remain available; calendar actions and subscription settings can be disclosed on demand. Wide desktops retain the side-by-side month and agenda.
- The included Motion Mini library coordinates meaningful menu, disclosure, step and feedback transitions without delaying the real interaction or focus. Reduced motion and failure fallback remain supported.
- Project copyright: W-SING-HUNG. The source includes the MIT license and upstream notices.

## 1.4.0

- **工作台与信息层级**：更新首页、导航、表面层级和活动列表；根据实际记录呈现状态计数和筛选结果，新用户直接进入清楚的首次创建流程。手机按实际宽度重新安排状态与标题，平板保留触控和横竖屏连续体验。
- **日历与回应**：宽桌面同时展示月历和所选日期安排；日程类别辅以形状标记。单次与系列回应显示真实完成进度，已保存的选择具有持久、明确的反馈。
- **交互运动**：统一用于模式切换、确认及细小状态变化的受控动效；在界面可操作后执行，响应减少动效偏好并取消已经离开的界面的旧动效。
- **弱网与任务连续性**：独立请求并行加载，已提交任务的旧回包不强制改变用户当前页面；保留真实保存结果和下一步反馈。选择预约时段后，窄屏会将下一步输入区域带入可见范围。团队筛选可即时显示已读取的活动，并重新核验访问权限和结果。

### English

- Refined the landing page, workspace surfaces, navigation and activity lists; status counts and filters reflect actual records. First-use screens emphasize the next meaningful action. Mobile titles and state controls have room to read, while tablet touch and orientation remain supported.
- The monthly calendar and selected-day agenda share a wide desktop canvas. Calendar categories include shape cues. Group and series responses show actual completion progress and persistent feedback for recorded choices.
- A coordinated motion layer supports real view switches, confirmation and small state changes after the interface is usable. Reduced-motion preferences and obsolete screen transitions are respected.
- Independent loading requests run concurrently; a completed request no longer takes the user back to a page they left. The saved result remains available. When a guest chooses a time on a compact screen, the next input remains visible. Team activity filters show already-loaded data while rechecking permission and refreshing the results.

## 1.3.1

- 修正英文预约、改期页面时区提示的句末标点，以及回应截止时间分享文案的括号，保留中文原有标点。
- Corrected English punctuation in time-zone guidance on booking and rescheduling pages and in shared response-deadline text; Chinese punctuation remains unchanged.

## 1.3.0

- **简体中文与 English**：界面语言可切换并记忆，参与者填写的内容不自动翻译；英文使用指南、隐私与条款同步提供。公开中英页面提供规范的语言链接及站点地图，邀请、私人安排和账户页面不参与搜索索引。
- **分享与后续组织**：英文界面分享英文邀请链接；参与完成或时间确定后，可直接发起自己的活动。
- **手机、平板与电脑**：优化粗指针触控目标与平板工作台布局，竖屏紧凑导航、横屏宽区侧栏；旋转时保留未提交的候选内容。修正窄平板新建邀约和系列表单控件越框。
- **私人日历订阅**：创建、轮换或撤销只读订阅链接。默认忙闲模式，详细模式遵循当前访问权限；日历应用按其刷新间隔读取。
- **账户保护与运维**：成功登录后限制保留的有效会话；账户设置支持密码确认后退出其他会话。SQLite 备份校验依据已记录迁移校验数据库结构，新增可先预览再执行的过期技术记录清理命令。

- **交互与可访问性**：依据 [设计规范与验收标准](DESIGN.md) 改善月历辅助日期、表单边界与键盘焦点的可辨识性，并适配文字间距调整。明确多人邀约中的不确定意向和回应资料可见范围。
- **密码政策**：新密码采用 15–128 个 Unicode 码点并在本地检查常见及可预期的完整密码；原有密码仍可用于登录及确认。
- **日历互操作**：取消预约的独立日历记录标明不占用时间，保留原日历身份和修订信息。

### English release notes

- Switch between English and Simplified Chinese with a remembered language preference and matching public help and policy pages; user-entered content is unchanged. Public language variants are listed in the sitemap, while private pages and invitation links carry no-index controls.
- English invitations carry the selected language. Guests can start their own plan after a response or confirmed event.
- Refined touch targets and tablet workspaces: compact navigation at portrait widths, a sidebar on wider displays, preserved scheduling drafts across orientation changes, and contained candidate-time form controls.
- Subscribe to a private read-only calendar feed, with busy-only or permission-aware detail modes and explicit link rotation or revocation. Calendar apps retrieve updates on their own schedules.
- Improved account-session controls and migration-aware SQLite backup validation. A separate maintenance command previews or removes eligible expired technical records.

- Improved calendar text, necessary form boundaries, keyboard focus and text-spacing behavior using the [design and accessibility criteria](DESIGN.md). Clarified uncertain responses and name visibility at voting time.
- New passwords use 15–128 Unicode code points and local whole-password screening for common and predictable values. Existing sign-in and password confirmation continue to accept the existing password.
- Standalone cancelled appointment calendar records remain identifiable and mark the time as transparent.

### 从 1.2 升级 / Upgrade from 1.2

按[部署指南](DEPLOYMENT.md)备份数据，先在独立副本应用编号迁移并验证旧邀请、账户、预约、日历与新的订阅操作，再切换服务。新订阅需要用户主动开启。Keep the matching previous executable and backup. Your previous links and confirmed schedules remain usable; calendar subscriptions must be created by the account holder.

## 1.2.0

- **长期组织**：给邀约和系列计划设回应截止、手动暂停或继续收集。归档与恢复只整理活动列表；原邀请与已定日期继续有效，仍计入活动数量上限。未来候选耗尽或系列不足所需场次时，保留原回应并停止收取新回应。复制活动时选择新日期，新链接和投票独立生成，不带原回应、参与凭据或确认状态。
- **分享快捷文案**：整理并分享催票、定档和改期信息，由用户选择发送渠道。
- **私人忙时段**：管理单次或有限的每周重复安排。只对本人显示名称，防止与自己已确认的预约、活动或其他忙时段发生冲突，不改动其他已定日程。
- **原地改期**：主办人或持有原私人管理凭据的来宾可为未来确认预约选择新时间；新时间成功前保留原预约。沿用预约身份与日历标识，更新修订。
- **预约资料清除**：已结束或取消的预约可由主办人清除来宾称呼、联系方式和备注，保留非个人时间记录；旧来宾凭据失效。
- **站内通知**：授权用户可查看与回应、活动、团队及预约相关的变化，可分页和标记已读。读取时根据当前权限显示，撤回访问权限后相应通知不再可见。
- **备份运维**：新增 SQLite 在线备份与只读验证命令，不覆盖已有备份文件。
- **开放协作**：增加英文介绍、使用指南、公开贡献准则、问题模板与私下安全反馈说明。网页实际界面仍为简体中文。

### 从 1.1 升级

按[部署指南](DEPLOYMENT.md)备份现有数据并在独立副本上应用新版本的编号迁移。验证旧邀约、系列、团队、预约、账户及新加入的功能后再切换服务；保留旧版本与升级前备份。现有活动、链接与预约不会因新增的整理功能自动归档、关闭或取消。

## 1.1.0

RendeLoom 从多人约时间扩展为可自行部署的协同日程工作台。现有邀约及对外邀请链接继续使用。

- **团队空间**：创建固定小组，发出七天有效、一次性使用的邀请，以所有者、编辑者和查看者角色共同组织活动。将自己发起的活动在个人与有编辑权限的空间之间移动。成员访问退出后失效；删除空间时其他成员发起的活动回到各自个人工作台。
- **系列计划**：一次收集多个候选时间的回应，为 2–5 场活动挑选互不重叠的日期。推荐先降低必要成员缺席及待定次数，再改善确认出席机会最少者的覆盖。管理者可核对推荐、选择组合、确认或重新开放，并编辑标题、地点和说明；参与者下载包含全部场次的日历。
- **个人预约**：设置每周空闲时间和日期例外，创建不同会面时长、提前量、开放范围、间隔及每日限制的预约链接。来宾确认后获得私人管理链接，能查看、取消和下载自己的预约。提交连接中断后，可以通过原浏览器检查已有预约。
- **时间协调**：个人新预约与本人创建并定档的活动共享已占用时间，已确认预约的前后留白也计入时间限制。加入团队不是确认个人出席；外部日历以文件对照或下载方式使用。
- **我的日历**：在选定时区查看个人月历，汇总自身已确定的邀约、系列场次和确认预约，可下载整月 `.ics`；月度超出 5,000 条日程时改为按日查看和下载。失去空间访问权限后，仍存在的本人承诺只显示占用，不展示空间活动详情。
- **账户管理**：可更改称呼、查看及结束登录会话、轮换恢复码，并使用当前密码导出账户资料。

### 从 1.0 升级

1. 下载新版本源码，核对 SHA-256，将其解压到独立目录。
2. 按[部署指南](DEPLOYMENT.md)备份现有 SQLite 或 D1 数据。将新版本指向一份独立备份副本，执行 `npm test`，然后用 Node.js 24 `npm start`（或对应目标部署流程）应用编号迁移。在旧活动、新活动与账号功能均正常后再切换服务。
3. 保留旧版本及升级前备份，保持原数据库位置和 HTTPS 域名的设置。新版本不会自动修改过去已存在的日程冲突；请根据实际安排协调这些时间。

更多使用方式见网站 `/guide`；公开部署说明见[部署指南](DEPLOYMENT.md)和[安全说明](SECURITY.md)。

## 1.0.0

多人邀约、三态回复、必要成员优先、当地时区、本机日历冲突对照、确定时间及独立日历导出。包括开源自托管、账户恢复、基础访问权限及删除管理。

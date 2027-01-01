# Design and accessibility · 设计与无障碍

RendeLoom is designed around the same scheduling tasks on phones, tablets and computers. Interfaces should make the next action easy to find, communicate what has changed, and let participants finish their tasks without an unnecessary account or avoidable loss of entered information.

## Design decisions

| Area | Product approach | Reference and verification |
| --- | --- | --- |
| Touch and pointer input | Measure the interactive hit region, not the pictogram. Primary controls on touch devices aim for 44 × 44 CSS px; compact calendar grids may use narrower cells while maintaining spacing and readable labels. Pointer-based desktop layouts can be denser. | [WCAG 2.2 minimum target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum) sets a 24 × 24 CSS-pixel AA threshold with specific exceptions, including spacing. [Enhanced target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html) is a 44 × 44 CSS-pixel AAA target with its own exceptions. [Apple HIG buttons](https://developer.apple.com/design/human-interface-guidelines/buttons) and [Material accessibility guidance](https://m3.material.io/foundations/designing/structure) use native pt and dp units; they inform ergonomics rather than define web CSS requirements. |
| Type and spacing | The application starts at 16 CSS px with 1.55 line height; headings and supplementary labels use distinct roles. Group an input with its label and related feedback, and let text wrap when its available space changes. Status and activity title columns must not compete for a few characters on narrow screens. Keep secondary detail and control states distinguishable from the primary task. | WCAG does not prescribe a universal default font size. [Resize text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html) addresses enlargement up to 200%. [Text spacing](https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html) addresses user overrides, not mandatory default tracking. See the [proximity principle](https://www.nngroup.com/articles/gestalt-proximity/) for meaningful grouping. |
| Color and state | Dark text on light surfaces, a blue primary action and distinct interaction states. Keep required field boundaries and focus indicators legible against the actual adjacent surface; do not apply a stronger border indiscriminately to decorative cards. | [Contrast (minimum)](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) uses 4.5:1 for ordinary text and 3:1 for qualifying large text. [Non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) uses 3:1 for visual information necessary to identify controls and states, with defined exceptions. [Use of color](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html) requires meaningful information to be available beyond color alone. |
| Keyboard | Use labeled form controls, native buttons and dialogs, an explicit visible focus indicator, and restore focus after navigation or dismissing a dialog or compact menu. Creation and response forms retain unsent entries when returning to the same in-app history entry or changing language. Leaving a dialog without confirming restores the still-current control. Restoring an activity row after keyboard history navigation or a read retry keeps its three-pixel outline inside the list edge until focus leaves or the input modality changes. | [Focus visible](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html), [Focus not obscured (minimum)](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html), and [Labels or instructions](https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions.html). Verify with real Tab, Enter, and Escape operations. |
| Responsive layout | Compact workspace navigation opens at narrower content widths; larger tablet landscape and desktop layouts retain the sidebar. Resizing should preserve form data, selected dates and other active state. Long scheduling tables may scroll within their own region. On wide desktops the selected-day agenda sits beside the month; it remains in the document flow on smaller devices. The active input should be visible when a multi-step task advances to it. | [Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) addresses usability at a width equivalent to 320 CSS px and permits separate scrolling of content that requires a two-dimensional layout, such as data tables. Breakpoints are application layout choices, not universal hardware specifications. |
| Compact task hierarchy | Keep core scheduling actions discoverable; optional settings are disclosed on demand and preserve their values. After choosing a time, guests can confirm details or return explicitly to the chosen slot. Successful submissions expose the persistent result. Selected-day and team section navigation lead directly to their actual content. Vertical page length depends on real available times and events; it has no universal maximum. | [Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow) protects information and function at 320 CSS px, and [Focus not obscured](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum) protects keyboard navigation from author-created overlays. [Apple HIG disclosure controls](https://developer.apple.com/design/human-interface-guidelines/disclosure-controls), [NN/g scrolling and attention](https://www.nngroup.com/articles/scrolling-and-attention/) and [progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/) guide prioritization, not a fixed number of screens. Verify actual task entry, elapsed scroll distance, chosen-time and response feedback with phone viewports; retain full data and interaction quality. |
| Time selection and dense schedules | Offer only server-supplied available starts. On compact displays, choose a date, an available hour and a specific start before confirming details. Group by local day, hour and offset; repeat-hour and overnight options remain distinct. The duration, date and time zone are stated in context instead of repeated on every ordinary time row. A dense hour is paginated when needed; all exact UTC starts remain accessible. Weekly availability and date exceptions use a single editable draft, compact summaries and searchable, paginated date entries rather than expanding every form at once. | [Apple HIG pickers](https://developer.apple.com/design/human-interface-guidelines/pickers), [Lists and tables](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables), [Disclosure controls](https://developer.apple.com/design/human-interface-guidelines/disclosure-controls), [Cal.com availability](https://cal.com/help/availabilities/availability-dashboard-overview), [Acuity scheduling elements](https://help.acuityscheduling.com/hc/en-us/articles/16676894249101-Elements-of-a-scheduler). These are interaction references, not requirements to reproduce another product. [WCAG redundant entry](https://www.w3.org/WAI/WCAG22/Understanding/redundant-entry) and [error identification](https://www.w3.org/WAI/WCAG22/Understanding/error-identification) guide draft preservation and validation. Verify choices against the full API set, actual transitions, keyboard focus and saved data; page size is a design choice. |
| Motion and feedback | The CSS motion tokens support immediate state feedback; the application motion layer uses 125 ms for small selections, 180 ms for focused content changes, 220 ms for panel entrances and 240 ms for confirmation. State, focus and result rendering do not wait for motion. Respect reduced-motion preferences at startup and when they change during a session; cancel obsolete effects on navigation. While work is in flight, announce real saving activity through a status region outside the busy form, prevent duplicate requests, and prevent obsolete responses from replacing the current route. | [Animation from interactions](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html) is an enhanced AAA criterion. [Status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) addresses programmatically determinable status changes. [Nielsen's response-time guidance](https://www.nngroup.com/articles/response-times-3-important-limits/) distinguishes perceived immediacy, continued task flow and longer waits. The motion tokens are product choices, not normative durations. |
| Scheduling language | Keep response meanings consistent across group polls and series plans. Explain uncertain availability, local time zones, and access to response data at the relevant action. Keep guest participation and confirmed-calendar actions separate from account creation. Show true counts and answer progress only from the available data; avoid duplicated calls to action and empty filters during first use. | [Nielsen Norman Group usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) describe understandable terminology, user control, system feedback and error prevention. |

## Reading and finding help

The bilingual guide keeps a chapter index beside the text on wide screens. On a narrow screen the current chapter stays visible in a single expandable row. Native section links preserve browser history and remain usable without JavaScript. The language switch follows the chapter being read. Related tasks in long chapters have their own headings; direct links to a question open its answer. The design follows the [US Web Design System in-page navigation pattern](https://designsystem.digital.gov/components/in-page-navigation/) and [W3C guidance on bypassing blocks of content](https://www.w3.org/WAI/WCAG22/Understanding/bypass-blocks.html).

## Calendar and form navigation

The month grid has one Tab stop. Arrow keys move by day or week, Home and End move to the ends of the week, and Page Up/Down changes the month. Hold Shift with Page Up/Down to change the year. Selecting the month title opens a native date field for a direct jump. The selected day remains available in the agenda independently of viewport size. See the [WAI-ARIA grid pattern](https://www.w3.org/WAI/ARIA/apg/patterns/grid/).

Booking and rescheduling use the same direct-date disclosure alongside the week controls. Keep a labeled native date input within the host’s date bounds, with a single explicit Go action. The chosen date stays selected even when its availability is empty; a changed booking window or scheduling time zone asks for a fresh choice. A failed request retains the previous view and entered date for retry, and the compact layout moves focus to the time selection after success. The [HTML date input](https://html.spec.whatwg.org/multipage/input.html#date-state-(type=date)), [WAI-ARIA disclosure pattern](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/) and [Apple picker guidance](https://developer.apple.com/design/human-interface-guidelines/pickers) inform the native control and compact interaction.

A new group poll can contain up to 32 candidate times. A multi-session plan can contain up to 18. On submission, an invalid time is identified next to the relevant input, including duplicate candidates or a local time that does not exist. The other values stay in place. Removing a candidate returns keyboard focus to an adjacent row. See [WCAG error identification](https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html).

### Propose multiple dates and times

Keep the existing direct input for short lists. A separate bulk-date chooser allows an organizer to select non-consecutive dates, navigate across months and enter exact start times. Its calendar supports keyboard movement independent of selection. Show the proposed combinations and whether the operation adds to or replaces the current draft; apply changes only after confirmation and make the latest batch reversible. Validate all combinations using the same local-time conversion as direct entry. Do not silently move nonexistent or ambiguous local times, discard partial input, or shorten a list to fit its limit. A batch on a shared invitation adds new candidates; withdrawing existing candidates remains a separate, explicit action.

A long candidate list may be summarized by date, preserving each exact time and corresponding calendar-conflict information. The summary is a view of the editable fields rather than a second copy of the schedule. Open a date to edit its original row, and reveal the relevant input when native or scheduling validation identifies an error. Keep focus clear of fixed navigation on compact screens. References: [Doodle group poll creation](https://help.doodle.com/en/articles/9457353-how-do-i-create-a-group-poll), [Rallly poll creation](https://support.rallly.co/polls/create), [WAI-ARIA date picker dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/examples/datepicker-dialog/), [WCAG error identification](https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html), and [focus not obscured](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html).

### Checking a participant's own calendar

A signed-in respondent may explicitly check the currently offered future intervals against their own RendeLoom commitments. This is a separate, account-scoped action from the local calendar-file comparison and the guest response form. Use a textual mark at each overlapping time and a status summary, without changing the participant’s existing or unanswered choices. When earlier responses are collapsed, their summary still identifies the overlap count; an explicit review action opens the group and moves focus to the relevant choice. The comparison never expands an earlier-response group on its own. Remove obsolete results on account or page changes, and let the person check again or hide the marks. [Outlook Scheduling Poll voting](https://support.microsoft.com/en-us/outlook/scheduling-poll-voting) presents personal availability alongside meeting choices, and [Doodle’s calendar connection guidance](https://help.doodle.com/en/articles/9457232-calendar-connection-faq) distinguishes calendar access from participation. RendeLoom's comparison uses only records already in the account, without connecting external services or making calendar holds. See [WCAG status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) and the [minimum target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html).

### Confirming several sessions

State the selected and required counts beside the series choices. Identify overlapping selected intervals beside the affected native checkboxes, with a textual explanation that does not rely on color. Preserve the user's choices, allow adjacent sessions, and offer a shortcut to the one confirmation action when the selection is valid. The confirmation request still checks current scheduling conflicts on the server. References: [WCAG error identification](https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html) and [status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html).

### Candidate revisions

Keep a shared invitation stable when the organizer changes possible times. An unanswered time represents missing information, not availability or unavailability. Preserve saved answers for unchanged times, make only still-future unanswered choices easy to find, and give precise feedback when a saved page encounters a newer candidate list. Keep a withdrawn time distinct from a newly proposed time even if their start times match. References: [WCAG 2.2 redundant entry](https://www.w3.org/WAI/WCAG22/Understanding/redundant-entry.html) and [Doodle candidate editing](https://help.doodle.com/en/articles/9457348-how-do-i-edit-my-group-poll).

### Responding to many candidate times

Keep the three answers for each time as native radio controls. A ballot with more than six rows offers a compact disclosure to apply a choice to unanswered rows. It does not replace existing answers or save the form. Undo is limited to the most recent fill and preserves later manual edits. During submission, keep the sent choices fixed; a failed request restores the controls without discarding the participant's entries.

References: [WAI-ARIA disclosure pattern](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/), [radio group pattern](https://www.w3.org/WAI/ARIA/apg/patterns/radio/), and [WCAG target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html).

### Response transfer and draft continuity

A participant who saves a response on one device may need to answer additional candidates on another. Distinguish the shared invitation from a short-lived private transfer link; describe the effect before either device acts. A recipient confirms the transfer in a native dialog. An already occupied recipient browser preserves its separate response. Draft data that has not yet been submitted stays in the original page session: it is retained for a bounded set of recent in-app history entries, not saved in browser storage or carried to another device. When returning, compare the current response identity and available candidate times before restoring a draft. Clear the history draft after a successful save or account change.

References: [Doodle response editing](https://help.doodle.com/en/articles/9457214-how-do-i-change-my-votes-in-a-group-poll), [Rallly responses across browsers](https://support.rallly.co/guide/multiple-responses), [WCAG redundant entry](https://www.w3.org/WAI/WCAG22/Understanding/redundant-entry.html), [WAI-ARIA native dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/). Verify the response identity, original link, required-attendee status and saved choices through actual changes, concurrent tabs and an interrupted request.

### Account continuity

A page belongs to the account that opened it, even when another tab changes the shared session cookie. Account-specific controls and downloads retain that identity; the server checks its session and the page's identity before completing an operation. Independent invitations and private guest links keep their own scopes. Verify session-change notifications before exposing data or resetting a draft. A temporary session-check failure preserves the old account's unsent entries without presenting them to an unverified account; returning to the same verified identity keeps the form available. If the account changes, discard the previous account's page state before opening the new account's view.

## 设计约定

- 触控区域按真实可点击范围衡量，不把图标本体尺寸误认为触控区。电脑的精细指针与手机、平板的粗指针采用适合的密度。
- 正文、次要说明和标题承担不同信息层级；用实际可阅读的内容决定排版，在缩放、文字间距调整与横竖屏时保持内容和功能。
- 正文、重要图形、控件边界及选中/焦点状态分别判断对比度。颜色不应成为理解日程类型或选择状态的唯一途径。
- 适配断点依据可用内容空间和任务流程，手机、平板竖横屏及电脑使用同一产品数据。动效用于反馈，不代替状态信息。
- 预约按真实日期和可用小时定位具体时刻，保留时区变化及重复小时；同一时区、日期与时长不在每行重复。状态筛选和长日期例外使用真实计数、紧凑摘要与可检索分层编辑。
- 对会产生真实权限变化的成员角色操作，先展示当前角色、目标角色与权限含义，再明确确认；键盘移动与关闭对话框均不会提交。
- 预约检索覆盖符合筛选条件的全部记录，不只搜索当前页。搜索词和未提交的筛选值属于当前账号，保持在其页面状态及请求体中。 来宾姓名、联系方式与邀约或系列标题搜索使用 Unicode NFC 规范等价比较；保留原搜索文字及各入口的既有匹配规则。
- 系列定档时在选择区显示场次数量及重叠反馈，按实际时间区间标明冲突；选齐互不重叠的有效场次后快速定位唯一确定操作。系列定档后的日历场次选择与原回应、发起人定档互相独立。移动端优先显示确定的时间，再提供清晰的下载动作。
- 对照时区的共同时间来自各地区配置的工作日和工作时段。紧凑选择控件提供全部匹配的开始时间；查找和预览不会改动邀约，只有明确添加后才进入候选。
- 参与者主动核对站内本人日程，结果仅以文字标记重叠时段，与本地日历文件核对和免登录回应分别处理；已有回应和未选时段保持不变。
- 预约统计使用已应用筛选和列表的状态判断时间，覆盖匹配记录而不受当前分页限制。汇总与类型明细使用同一份数据，按类型查找和分页不改变统计总数，下载操作保持可见。CSV 汇总全部预约类型、状态数量和已确认时长，不复制来宾字段或搜索词。

## Verification

Run the application checks with Node.js 24:

```sh
npm test
```

The browser regression suite uses Chromium with an isolated SQLite database. Install the browser driver and use an installed Chrome/Chromium instance:

```sh
python -m pip install 'playwright==1.55.0'
python scripts/check-viewport.py
python scripts/check-home-choices.py
python scripts/check-account-entry.py
python scripts/check-guide-navigation.py
python scripts/check-ballot-shortcuts.py
python scripts/check-calendar-navigation.py
python scripts/check-candidate-errors.py
python scripts/check-candidate-expiry.py
python scripts/check-candidate-revisions.py
python scripts/check-calendar-candidates.py
python scripts/check-invitation-calendar.py
python scripts/check-candidate-batch.py
python scripts/check-zone-planner.py
python scripts/check-availability-range.py
python scripts/check-invitation-account-scope.py
python scripts/check-private-account-scope.py
python scripts/check-scoped-downloads.py
python scripts/check-sensitive-account-delivery.py
python scripts/check-session-races.py
python scripts/check-bilingual.py
python scripts/check-tablet.py
python scripts/check-accessibility.py
python scripts/check-async-experience.py
python scripts/check-booking-focus.py
python scripts/check-booking-date-jump.py
python scripts/check-unicode-search.py
python scripts/check-booking-feedback.py
python scripts/check-booking-list-feedback.py
python scripts/check-booking-admin.py
python scripts/check-booking-report.py
python scripts/check-polish.py
python scripts/check-workspace-activity.py
python scripts/check-workspace-lists.py
python scripts/check-motion.py
python scripts/check-motion-sequence.py
python scripts/check-mobile-flow.py
python scripts/check-settings-flow.py
python scripts/check-time-picker.py
python scripts/check-time-picker-extreme.py
python scripts/check-common-components.py
python scripts/check-vote-matrix.py
python scripts/check-vote-language.py
python scripts/check-navigation-drafts.py
python scripts/check-response-transfer.py
python scripts/check-series-calendar.py
```

The browser tests cover measured viewport and pointer profiles, keyboard interactions, actual scheduling workflows, form geometry, language changes and selected accessibility criteria. User agents, operating systems, input methods and user preferences vary; verify relevant behavior on the environments you support.

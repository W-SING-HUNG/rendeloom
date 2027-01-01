// The server emits fixed application diagnostics, not localized user content.
// These keys intentionally match the original messages, not just broad codes.
const messages=new Map(`
不支持此操作。|This operation is not supported.
不支持此操作|This operation is not supported.
不支持此请求方式。|This request method is not supported.
此操作不受支持。|This operation is not supported.
当前密码不正确。|Your current password is incorrect.
找不到这个登录会话。|This sign-in session could not be found.
请先登录。|Please sign in first.
请先登录|Please sign in first.
恢复码已更新，请重新操作。|The recovery code has changed. Please try again.
新密码须与当前密码不同。|Choose a new password different from your current password.
此邮箱无法注册。可尝试登录或使用恢复码。|This email address cannot be registered. Try signing in or using your recovery code.
称呼须为 1 至 60 个可显示字符。|Your display name must contain 1 to 60 visible characters.
请从本站页面操作。|Please perform this action from this website.
请从本站重新操作。|Please retry this action from this website.
请使用 15 至 128 个字符的密码。|Use a password of 15 to 128 characters.
此密码较常见或容易猜到。请选择独有的长密码。|This password is common or easy to guess. Choose a long, unique password.
请求格式不正确。|The request format is invalid.
请求格式须为 JSON。|The request must be JSON.
请输入有效的邮箱地址。|Enter a valid email address.
邮箱或密码不正确。|The email address or password is incorrect.
邮箱或恢复码不正确。|The email address or recovery code is incorrect.
可约时段不能相互重叠。|Availability periods cannot overlap.
可约时段的结束时间必须晚于开始时间。|An availability period must end after it starts.
可约时间请填写为 HH:mm。|Enter availability times in HH:mm format.
同一日期只需设置一条例外。|Use just one exception for each date.
日期例外格式有误。|The date exception format is invalid.
日期格式无效。|The date format is invalid.
最多可设置 366 个特殊日期。|You can configure up to 366 date exceptions.
每一天最多设置 8 段可约时间。|You can configure up to 8 availability periods per day.
请填写一周七天的时间规则。|Enter availability rules for all seven days of the week.
请填写完整的开始与结束时间。|Enter both a start and an end time.
请输入可约时间规则。|Enter your availability rules.
请选择有效的候选时间。|Select a valid available time.
请选择有效的时区。|Choose a valid time zone.
请选择有效时区|Choose a valid time zone.
请选择有效时区。|Choose a valid time zone.
分页或查询范围不正确。|The page or query range is invalid.
只有尚未开始的已确认预约可以改期。|Only confirmed appointments that have not started can be rescheduled.
已结束的预约不能取消。|Completed appointments cannot be cancelled.
找不到此预约链接。|This booking link could not be found.
改期操作较多，请稍后再试。|Too many rescheduling attempts. Please try again later.
暂未查询到这次预约，请保留原请求凭据后再核对。|This reservation has not been found. Keep the original request credential and check again.
查询过于频繁，请稍后再试。|Too many queries. Please try again later.
此网络的预约较多，请稍后再试。|Too many bookings from this network. Please try again later.
设置已由另一页面更新，请刷新后再保存。|Settings have changed in another page. Refresh before saving again.
这次创建对应的链接已更改或归档，请核对预约链接。|The link from this creation request has changed or been archived. Review your booking links.
创建请求与原设置不一致，请核对后再新建。|This creation request does not match its original settings. Review them before creating a new link.
创建请求凭据格式不正确。|The booking link creation credential is invalid.
无法确认原创建结果，请核对预约链接。|Could not confirm the original creation result. Review your booking links.
请选择预约链接是否开放。|Choose whether this booking link is open.
这个时间已不可约，请重新选择。|This time is no longer available. Select another time.
这份预约凭据已用于另一份申请。|This booking credential has already been used for a different request.
这份预约的来宾资料及私人访问凭据已清除。|Guest details and private access credentials for this appointment have been erased.
预约凭据格式不正确。|The booking credential format is invalid.
预约取消或结束后才能清除来宾资料。|Guest details can be erased only after an appointment is cancelled or has ended.
预约状态不正确。|The appointment status is invalid.
预约筛选格式不正确。|The booking filters are invalid.
请填写完整的预约日期范围。|Enter both dates for the booking date range.
日期范围不正确。|The end date cannot precede the start date.
预约类型数量已达上限，请先整理旧链接。|The appointment type limit has been reached. Archive unused links first.
忙时段与已有预约或安排重叠，请先调整相关安排。|This busy period overlaps an existing appointment or commitment. Adjust the existing commitment first.
忙时段已经被更新，请刷新后再编辑。|This busy period has changed. Refresh before editing.
忙时段数量已达上限，请整理已有记录。|The busy period limit has been reached. Remove unused records.
找不到这段忙时段。|This busy period could not be found.
时段需精确到分钟，结束时间晚于开始且最多 31 天。|Use minute-precision times, with the end after the start and a duration no longer than 31 days.
请选择包含未来时间、且全部在前后 366 天内的忙时段。|Select busy periods that include future time and fall within 366 days of today.
重复时段彼此重叠，请增加重复间隔或缩短时长。|Recurring periods overlap. Increase the interval or shorten their duration.
重复时段的首次起止时间遇到时区歧义，请重新选择。|The first occurrence has an ambiguous time-zone transition. Choose different start and end times.
重复时段结束时间不正确。|The recurring period end time is invalid.
找不到这个活动。|This event could not be found.
找不到这个活动|This event could not be found.
活动信息刚刚更新，请刷新后再编辑。|Event details have changed. Refresh before editing.
请填写完整的活动信息。|Complete the event details.
你没有向此工作区添加活动的权限。|You do not have permission to add events to this workspace.
你没有管理此活动的权限。|You do not have permission to manage this event.
只有原创建者可以移动活动。|Only the original creator can move the event.
工作区权限或活动归属刚刚改变，请刷新后再试。|Workspace permissions or event ownership have changed. Refresh and try again.
请选择有效工作区。|Choose a valid workspace.
提交内容过长。|The submitted content is too large.
请使用 JSON 格式提交。|Submit the request as JSON.
请求内容不能为空。|The request body must not be empty.
请求内容无法读取。|The request body could not be read.
请求内容格式不正确。|The request body format is invalid.
找不到这条更新。|This update could not be found.
查询范围不正确。|The query range is invalid.
剩余候选时间不足，请组织者创建新的安排。|Not enough candidate times remain. Ask the organizer to make a new plan.
回应截止必须在当前时间之后、最早一个未来候选开始前。|The response deadline must be after now and before the earliest future candidate time.
回应截止时间已过。|The response deadline has passed.
已定档活动仅可整理归档；如需重新征集，请先开放。|Finalized events can only be archived. Reopen the event before collecting new responses.
新时间相互重叠，无法安排全部场次。|The new times overlap, so not all sessions can be scheduled.
新计划需要与原计划同样数量的候选时段。|The new plan must have the same number of candidate times as the original.
时间已确定，请组织者重新开放后再修改。|The time is finalized. Ask the organizer to reopen the event before editing.
时间已确定，请发起人重新开放后再修改|The time is finalized. Ask the organizer to reopen the event before editing.
管理设置、活动状态或权限已更新，请刷新后再操作。|Event settings, status, or permissions have changed. Refresh and try again.
管理设置已在另一页面更新，请刷新后操作。|Management settings have changed in another page. Refresh before editing.
组织者已暂停收集回应。|The organizer has paused responses.
计划数量或权限已经改变，无法复制。|The plan limit or your permissions have changed, so the event cannot be duplicated.
请为新活动选择不重复的未来时间。|Choose distinct future times for the new event.
请填写完整的管理设置。|Complete all management settings.
请选择有效日期和时间。|Choose a valid date and time.
一次可查看 1 至 62 天的日程。|View 1 to 62 days of your schedule at a time.
该范围内日程较多，请缩短查询日期。|There are too many events in this range. Choose a shorter date range.
不能确定已经开始的时段，请复制活动重新选择时间。|A time that has already started cannot be finalized. Duplicate this event to select new dates.
候选时间无效|A candidate time is invalid.
候选时间需要包含时区|Candidate times must include a time-zone offset.
原候选时间已经过去，请复制活动选择新日期。|The original candidate times have passed. Duplicate the event and choose new dates.
找不到这份回复|This response could not be found.
操作过于频繁，请稍后再试。|Too many actions. Please try again later.
时间已经确定；如要更改，请先重新开放|The event has been finalized. Reopen it before changing the time.
时间确定后即可添加到日历|You can add it to your calendar once the time is finalized.
此时段与创建者的其他已定活动、预约或忙时冲突，请选择另一个时间。|This time conflicts with the creator's confirmed events, appointments or busy periods. Choose another time.
此活动的参与人数已满|This event has reached its participant limit.
活动或权限已经改变。|The event or your permissions have changed.
活动数量已达上限（含归档），请删除不再需要的活动|The event limit has been reached, including archived events. Delete events you no longer need.
活动时长应为 5 至 1440 分钟|Event duration must be 5 to 1440 minutes.
请回答每个候选时间|Respond to every candidate time.
请添加 2 至 32 个候选时间|Add 2 to 32 candidate times.
请输入有效内容|Enter valid content.
请选择不重复的未来候选时段|Choose distinct future candidate times.
候选时间已经更新，请按新的时间重新核对。|Candidate times have changed. Review the updated times.
候选时间版本不正确。|The candidate revision is invalid.
请填写有效的候选时间调整。|Enter valid candidate changes.
请选择本活动当前的候选时间。|Choose current candidate times from this event.
已开始的候选时间不能撤回。|Candidate times that have started cannot be withdrawn.
请先重新开放活动，再调整候选时间。|Reopen the event before adjusting its candidate times.
请保留 3 至 18 个候选时间，并满足场次数量。|Keep 3 to 18 candidate times and enough for all sessions.
请保留 2 至 32 个候选时间。|Keep 2 to 32 candidate times.
撤回记录已达上限，请复制活动重新选择时间。|The withdrawn-candidate limit has been reached. Duplicate the event for new candidate times.
请保留足够不重叠的未来时段，以安排全部场次。|Keep enough non-overlapping future times for every session.
请至少保留一个未来候选时间。|Keep at least one future candidate time.
请选择是否为必要参与者|Choose whether this is a required participant.
请选择本活动的候选时间|Choose one of this event's candidate times.
这个网络提交的新回复较多，请稍后再试。|Too many new responses from this network. Please try again later.
这份回复已被移除，请重新打开邀约后提交。|This response was removed. Open the invitation again before submitting.
回应标识不正确。|The response identifier is invalid.
请刷新邀约页面，再提交或撤回回应。|Refresh the invitation page before submitting or withdrawing a response.
请先打开邀约页面，再转移这份回应。|Open the invitation in this browser before transferring a response.
这份回应无法转移，请从原设备重新创建转移链接。|This response cannot be transferred. Get a new transfer link from the original device.
此浏览器已有一份回应，请使用另一浏览器，避免覆盖原有回应。|This browser already has a response. Use another browser to avoid replacing it.
这份回应已在当前浏览器中，无需转移。|This response is already in this browser; no transfer is needed.
此浏览器的回应状态已改变，请查看最新回应后再操作。|This browser’s response has changed. Review the latest response before continuing.
尝试次数过多，请稍后再试。|Too many attempts. Please try again later.
候选时段应为不重复的未来时间。|Choose distinct future candidate times.
剩余候选时间不足或权限已改变，请刷新后操作。|Not enough candidate times remain, or your permissions have changed. Refresh and try again.
剩余候选时间不足，请复制系列选择新日期。|Not enough candidate times remain. Duplicate the series and choose new dates.
参与者回应或管理权限已经改变，请刷新后定案。|Responses or management permissions have changed. Refresh before finalizing.
可选时段相互重叠，无法排成所选场次。|The candidate times overlap, so the requested number of sessions cannot be scheduled.
回复已改变或管理权限已经变化。|The response or your management permissions have changed.
回复已改变或达到参与人数上限。|The response has changed, or the participant limit has been reached.
找不到这个系列计划。|This series could not be found.
日期确定后即可添加日历。|You can add this series to your calendar once the dates are finalized.
每场活动时长应为 5 至 1440 分钟。|Each session must last 5 to 1440 minutes.
系列日期已经确定，请联系组织者。|The series dates are finalized. Contact the organizer to make changes.
缺少计划的修订版本。|The plan revision is missing.
计划刚刚更新，请刷新后再编辑。|The plan has changed. Refresh before editing.
计划或权限已更新，请刷新后再编辑。|The plan or your permissions have changed. Refresh before editing.
计划数量已达上限（含归档），或工作区权限已改变。|The series limit, including archived plans, has been reached, or your workspace permissions have changed.
请回答每一个候选时段。|Respond to every candidate time.
请填写 3 至 18 个候选时间，不少于计划场次。|Enter 3 to 18 candidate times, at least as many as the planned sessions.
请选择 2 至 5 场活动。|Choose 2 to 5 sessions.
请选择是否必到。|Choose whether attendance is required.
请选择有效候选日期。|Choose valid candidate dates.
请选择正确场次数量的候选时间。|Choose the correct number of session times.
选中的日期不能相互重叠，也不能早于现在。|Selected times must not overlap or be in the past.
选中的日期与创建者其他已定活动、预约或忙时冲突，请选择其他时段。|These dates conflict with the creator's confirmed events, appointments or busy periods. Choose other times.
暂时无法处理，请稍后重试。|The request could not be processed. Please try again later.
没有这个接口。|This API route could not be found.
你已加入此团队。|You are already a member of this team.
团队名称需为 1 至 80 个可显示字符。|The team name must contain 1 to 80 visible characters.
团队所有者不可移除或更改权限。|The team owner cannot be removed or have their role changed.
团队空间数量已达上限。|The team workspace limit has been reached.
找不到此团队空间。|This team workspace could not be found.
找不到该成员。|This member could not be found.
成员角色已变化，请核对后重新操作。|The member role changed. Review it before trying again.
未使用的邀请数量已达上限。|The limit on unused invitations has been reached.
请选择编辑者或查看者。|Choose the Editor or Viewer role.
邀请已失效或已被使用。|This invitation has expired or has already been used.
邀请已失效，或团队人数已达上限。|The invitation is unavailable, or the team member limit has been reached.
邀请链接格式不正确。|The invitation link format is invalid.
需要团队空间所有者权限。|Workspace owner permission is required.
已有订阅。要获取新链接，请轮换订阅。|A subscription already exists. Rotate it to generate a new link.
订阅版本不正确。|The subscription revision is invalid.
订阅设置变更较多，请稍后再试。|Too many subscription changes. Please try again later.
订阅设置已经改变，请刷新后再操作。|Subscription settings have changed. Refresh and try again.
请选择有效的订阅隐私模式、日期范围和语言。|Choose a valid subscription privacy mode, date range and language.
请选择有效的候选时间和活动时长。|Choose valid candidate times and an event duration.
请选择不重复的未来候选时段。|Choose distinct candidate times in the future.
日程检查次数较多，请稍后再试。|Too many calendar checks. Try again later.
当前登录账号已改变，请刷新页面。|Your signed-in account has changed. Reload the page.
暂时无法确认操作身份，请重新打开页面后再试。|Could not confirm which identity to use. Reopen the page and try again.
当前页面版本不兼容，请刷新后重试。|This page version is incompatible. Reload and try again.
当前账号标识不正确。|The account identifier is invalid.
服务暂时繁忙，请稍后重试。|The service is busy. Try again shortly.
`.trim().split('\n').map(line=>line.split('|')));
const labels=new Map(`
你的称呼|Your display name
称呼|Display name
地点|Location
活动名称|Event name
活动说明|Event description
系列名称|Series name
说明|Description
预约名称|Appointment name
预约说明|Appointment description
预约备注|Appointment note
预约时长|Appointment duration
预约间隔|Appointment interval
开始前缓冲|Buffer before an appointment
结束后缓冲|Buffer after an appointment
最短预约提前时间|Minimum booking notice
开放日期范围|Booking window
每日预约上限|Daily booking limit
规则版本|Rule revision
预约版本|Appointment revision
查询范围|Query range
联系方式|Contact information
忙时段名称|Busy period name
总次数|Number of occurrences
重复间隔周数|Recurrence interval in weeks
`.trim().split('\n').map(line=>line.split('|')));

/** The caller retains the original HTTP status, stable code and Retry-After. */
export function localizedError(req,error){
 const original=typeof error==='string'?error:String(error?.message||'暂时无法处理，请稍后重试。');
 if(req.headers.get('X-RL-Language')?.trim().toLowerCase()!=='en')return original;
 if(messages.has(original))return messages.get(original);
 const field=/^(.+)格式不正确[。]?$/.exec(original);
 if(field&&labels.has(field[1]))return labels.get(field[1])+' is invalid.';
 const integer=/^(.+?)(?:应为|需为) (\d+) 至 (\d+) 的整数。$/.exec(original);
 if(integer&&labels.has(integer[1]))return labels.get(integer[1])+' must be an integer from '+integer[2]+' to '+integer[3]+'.';
 const repeated=/^重复时段 (\d+) 遇到时区切换中的重复或不存在时间，请调整时段。$/.exec(original);
 if(repeated)return 'Recurring period '+repeated[1]+' falls within an ambiguous or nonexistent local time. Adjust the period.';
 // Do not translate or expose arbitrary user-entered or internal text.
 return 'Unable to complete this request. Please check the details and try again.';
}

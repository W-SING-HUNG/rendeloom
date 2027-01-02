# RendeLoom user guide

[简体中文简介](../README.md) · [English project introduction](../README.en.md)

Switch between English and Simplified Chinese using the language menu. Chinese labels and their English equivalents are included below. All times for attendees and bookings can be viewed in their local time zones. A full English in-app guide is available at `/en/guide`.

## 1. Try an invitation

Open the example (`/demo`, **Try a demo / 体验示例**). It demonstrates a group scheduling poll. You can respond to candidate times and compare the aggregate result. The example does not create a live invitation. Choose **Compare with my calendar / 对照我的日历** to compare a calendar file, or **Try an example calendar / 用示例日历试试** to try the same comparison without selecting a personal file.

To organize actual events, create an account. Keep the recovery code displayed after registration. Email is the sign-in identifier; account recovery uses the saved code rather than an email reset link.

## 2. Invite a group and confirm a time

1. Choose **Create a poll / 发起邀约**, supply an event title, choose a duration and time zone, and enter at least two candidate times. Location and a short description are optional. Use **Add multiple dates / 批量添加** to choose several dates and exact start times together. Review the number of new candidates and the add or replace choice before applying. A long list can be summarized by date; select a day to edit its exact times, or undo the most recent batch. The calendar summary checks existing appointments and their buffers, confirmed activities and private busy blocks in your own RendeLoom calendar. You can adjust or continue with the suggested times. Use **Compare time zones / 对照时区** to compare an existing candidate or try another start time in up to eight regions. Adjust working days and hours for each region, including shifts that cross midnight. The comparison uses the dates and clocks that apply to the meeting. Choose a start interval and **Find shared hours** to find starts that keep the whole meeting within the selected regions’ configured hours. Review a matching start, then select **Add this time** to put it on the invitation.
2. Share the invitation link. Guests do not need an account. They enter a display name and respond to each candidate:

   | Button | Meaning |
   | --- | --- |
   | 可以 | I can attend. |
   | 待定 | I might be able to attend. |
   | 不方便 | I cannot attend. |

   For a longer invitation, use the fill option above the list to apply one answer to the remaining times. You can still change individual answers or undo the fill. When answering one time at a time, use the progress area to find the first unanswered time or go directly to the existing Save response button. Save when your choices are ready.

   Signed-in participants can choose **Check my RendeLoom calendar** to mark overlaps with their own commitments already recorded here. This is a private comparison of the invitation’s current times; it does not select an answer, save a response, or reserve a time. If earlier responses are collapsed, their overlap count remains visible on the disclosure summary. Choose Review earlier conflicts to open that part of the ballot and go to the first overlap. Choose Hide results to clear the marks or check again when your schedule changes. Guest voting and the local `.ics` file comparison continue to work without an account.

3. In the results view (**Results / 时段汇总**), compare the number of responses. If a particular member must attend, the organizer can mark that respondent as required under management (**Manage / 管理**). The ranking first reduces conflicts and uncertainty for required members, then considers the group as a whole. A person who has not responded is not automatically counted as unavailable. For longer polls, choose a result range, sort by time or availability, or choose All to compare every candidate together. The recommended time, when available, remains easy to find. When the clock turns back, compare the offsets next to a repeated time to tell the two instants apart.
4. Confirm a time. The same invitation link shows the confirmed appointment and lets attendees download an `.ics` file. If the plan changes, the organizer can reopen the event and share the updated result.

Reopen the invitation in the browser that submitted it to edit or withdraw while replies are open. To continue on another device, use the response transfer action on the original device and open its private link in the receiving browser within 15 minutes. Confirm the transfer there. The existing response moves to the new browser; it retains its choices and the old browser can no longer edit it. Keep the link private and separate from the group invitation. Cancel to keep your unfinished response on the receiving device, or confirm to use the previously saved response instead. A transfer cannot replace another saved response. Other people see aggregate preferences, not your complete named ballot.

## 3. Adjust an invitation or organize the next activity

If the proposed dates do not work, edit the candidate list on the existing invitation. For a plan you created, you can check your own calendar while adjusting its times. Add future dates individually or in a batch, or withdraw times that have not started. Guests reopen the same link and choose their availability for new times; their previously saved choices and required-attendee settings stay in place. New times count as unanswered, not as a No, Maybe or Yes. Review the fully answered future candidates before making a decision. Once a time begins, its saved response is kept for reference; guests do not have to answer or edit elapsed times. A closed or paused invitation stays closed when its dates are edited; reopen it separately when you are ready to collect answers. A confirmed invitation must be reopened before changing candidates. Each activity retains up to 256 withdrawn times. For a fresh round of scheduling after a gathering is over, duplicate the activity instead.

Use a reply deadline when the group needs a decision by a particular date. You can also pause replies yourself. Closing replies does not finalize the event. Once no future candidate remains, or a series can no longer select enough non-overlapping future sessions, responses are closed automatically and previous responses and links remain available. Reopen replies by changing the relevant settings or reopening the confirmed event.

Archiving only changes your organizers' lists. Archived events still count toward event limits. The original invitation remains available according to the event's status, and previously confirmed calendar downloads remain valid. Restore an archived event if you want to manage it alongside active plans.

When organizing the next gathering, duplicate an existing invitation or series and provide new candidate dates. A new event gets its own link and replies; old votes, participant editing credentials, finalization and archive states are not copied. You can share a prepared reminder, confirmation or updated-date message using the device's sharing controls. RendeLoom does not infer who failed to respond from an anonymous invitation.

## 4. Plan several sessions together

Open **Series plans / 系列计划** (`/series`) for multiple future gatherings. Offer 3–18 candidate times and choose 2–5 non-overlapping sessions of the specified duration. A single invitation gathers responses for all candidates.

For a reading group, a plan that maximizes total attendance can repeatedly exclude the same people. RendeLoom ranks valid combinations by reducing conflicts and uncertainty for necessary attendees first, then improving confirmed attendance of participants who would otherwise attend the fewest sessions; the remaining preferences break ties. The organizer can review the recommendation or select other times. Overlapping times are identified as choices change. Review the conflicts and adjust them without losing other selections. When exactly the required number of non-overlapping available sessions is selected, use Go to confirm or the confirmation button.

After confirmation, attendees can select the sessions to put in their own calendar or download them all. Use saved Yes responses to fill the selection if useful, then choose the exact sessions to download. This does not change the confirmed series or any saved responses. Managers may edit title, location and description; updated downloads retain calendar identities and use a newer revision. The downloaded file is not a live calendar subscription.

## 5. Create a collaboration space

Open **Teams / 团队协作** (`/workspaces`) and create a team. An owner creates a separate invitation for each new member. Invitations can be accepted once, expire after seven days and require the invited person to sign in and confirm.

| Role | Purpose |
| --- | --- |
| 所有者 — Owner | Manage the space, members, invitations and shared events. |
| 编辑者 — Editor | Create and manage the events in the space. |
| 查看者 — Viewer | Read shared events without managing them. |

Open a space to find its current events or view archived events. Returning from an event keeps your current or archived view and brings you back to the activity, if it is still available. Group poll and series lists also preserve searches and filters when you return or switch languages. Only people with the appropriate role can manage the space or its activities. To change a member’s role as owner, choose Change role beside that member, review the permissions and confirm. An ordinary event invitation is not a membership invitation. A member who leaves stops accessing the space; an event that they shared stays in that team unless the creator moves it back to their personal area before leaving. Deleting a space returns its other creators' events to their personal areas.

## 6. Open your time for appointments

- **Availability / 可用时间** (`/availability`): choose the correct time zone, edit a weekday or find specific dates, and save all weekly windows and exceptions together. Use **Set a date range** for a holiday or a temporary schedule. Choose all days or Monday to Friday, and review how many dates will change. Existing date-specific hours are kept by default. Apply the change to the draft, then save, or undo it before saving. You can return to unfinished availability edits after using another tool or switching languages within the same tab. Save before refreshing or signing out; if another device updates availability, reload the latest settings before saving.
- **Booking links / 预约链接** (`/appointment-types`): create a booking type, set meeting length, step, buffers, minimum notice, booking horizon and daily limit. If your first booking link creates a default availability profile, it uses the time zone you selected; an existing profile is not changed. Return after visiting Availability or booking records, or switching languages in the same tab, to continue unsaved link settings. Follow the displayed recovery action if a creation response is interrupted.
- **Bookings / 预约记录** (`/bookings`): start with upcoming meetings, including those in progress. Switch to past, cancelled or all. Filter by booking type, including archived types with records, and by start date in the displayed time zone (both date boundaries are inclusive). Search by part of a guest’s name or contact details across all pages of the current selection. Choose All to search across statuses. Separate words with spaces to match each word; booking notes are not searched. Canonically equivalent forms of the same written characters match (for example, a composed accented letter or the same letter plus a combining mark). This also applies to invitation and series title searches. Returning from a booking opens the previous filtered list. Choose Refresh to see the latest results. Open **Report** to see all records matching the applied filters, with counts by booking status and confirmed booking time. Switch from **Overview** to **By type** to find titles and page through the detailed counts and confirmed time. Those views use the same report snapshot; type search and pagination do not change its total or the CSV, which includes every type without guest names, contact details, notes or search text. A public booking link reveals the available time slots, not the other appointments or private event details.

A guest selects an available time and enters a name, contact information and optional note. The confirmed page provides a private management link. Keep that link private. It is the guest's way to see, cancel or change the appointment and download its calendar record. If the internet connection is interrupted during submission, return to the same booking link in the original browser and choose **Check for existing booking / 检查已有预约**.

When booking or rescheduling, use the previous and next week controls to browse, or open the displayed date range to choose a specific date within the host’s booking window. Choose **Go** to view that date, even if it has no available times. Keyboard focus reveals the entire focused date in the horizontal list; activate the date to select it. On compact screens, select a date first, then choose an actually available hour and a specific start. The hour picker groups starts by their local date and offset, including repeated hours during a clock change. After selecting a time, confirm the booking details. Changing the date or time returns to the corresponding choice and preserves the entered information.

When changing an appointment, the existing slot stays reserved until the replacement succeeds. The booking is updated in place, with the same management credential and calendar identity. For completed or cancelled appointments, the host can remove guest identity and contact details while retaining non-personal scheduling history.

Open **Private busy blocks / 私人忙时段** (`/busy`) and choose **Add busy block / 添加忙时段**. Private busy blocks reserve one period or a bounded weekly repetition; you can edit or remove them. They are visible to their owner, not to someone viewing a public booking page. Private busy periods, confirmed appointments (including buffers) and your own confirmed group/series commitments reserve time; they do not silently cancel existing decisions. Belonging to a team does not automatically put every team event on your personal calendar.

## 7. View your personal calendar

**My calendar / 我的日历** (`/calendar`) shows your own confirmed single events, series sessions, personal appointments and private busy periods. Select a date or a different display time zone. Download the month, or the selected day when the month contains too many records. On compact screens, select **View day** for the agenda, **Calendar actions** to download the calendar or manage private busy time, and **Calendar subscription** to configure your private feed.

For a downloaded file, replace or update an existing entry after changes. The calendar can also create a private, read-only subscription link that external calendar apps periodically retrieve. By default the subscription shows only busy times. A detailed mode includes permitted event titles and locations but keeps private busy-block titles, inaccessible team details and guest contact information out of the feed. In **Calendar subscription** choose Busy only (recommended), or Title and location, the next 30, 90 or 180 days and a feed language. The feed also includes the previous seven UTC days. Create or rotate the URL to display it once; copy it into a calendar app that can reach the installation. Keep it private; rotate or revoke it if exposed. Existing copies in external apps are not remotely deleted. Read-only subscriptions do not read your external calendar or change its existing events. When you no longer have access to a team space, a commitment you created that still occupies your time is shown without the team's private event details.

## 8. Read notifications

Open **Notifications / 站内通知** (`/inbox`) while signed in. Where your current account has the relevant permissions, it shows updates to responses, scheduling decisions, team membership and bookings. Choose **Unread** to see unread updates from across your inbox, or **All** to return to its history. Mark an update as read when you finish, or mark it unread to return to it later. **Mark all as read** clears your unread count without removing the updates. Notifications do not disclose guest contact details or reach anonymous participants by email or external push. If your access to an activity or team is removed, the notification is no longer visible.

## 9. Manage your account and your data

**Account settings / 账户设置** (`/account`) lets you change your display name or password, replace a recovery code, end active sessions and export your account data after password confirmation, including your own busy blocks, current calendar subscription settings (not the private URL) and notifications you can still access. Keep exports and recovery codes private. A new recovery code invalidates the previous one.

- Ordinary event guests see aggregate preferences and their own responses. Authorized activity managers can see respondent names; for series they can also see attendance coverage. A team member's access depends on their current role.
- A booking host can read contact details submitted for their own appointments. The public booking page does not disclose them.
- The web service stores the necessary event and account records; selected `.ics` comparison files stay on the device.
- If you delete your account, your own scheduling records and owned spaces are removed. Other people's events in owned spaces return to their respective owners. Downloaded personal calendar files are not remotely changed or deleted.

For a self-hosted installation, the [deployment guide](DEPLOYMENT.md) and [security guide](SECURITY.md) document data protection, backups and configuration.

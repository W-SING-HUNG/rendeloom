# Scheduling time zones · 预约时区

[中文](#日期与时区规则) · [IANA Time Zone Database](https://www.iana.org/time-zones)

## Dates and rules

A host's weekly hours describe a **local clock time**. A confirmed appointment is an **instant**, stored and exported in UTC. Updating a host's zone or installing new time-zone rules changes future availability calculations, not the instant of an existing appointment.

The server, Worker and browser use the same IANA **2026f** offsets from **2020-01-01 00:00 UTC** up to, but not including, **2040-01-01 00:00 UTC**. The range covers 597 geographical names and aliases, including fractional-hour changes. Outside that interval, dates use the operating environment's historical or projected rules. This retains historical sub-minute offsets and date-line changes without projecting the last bundled offset indefinitely. An identifier unknown to the environment is supported inside the bundled interval; outside it, an unknown identifier cannot be resolved.

Within that interval the version shipped with the application is authoritative, even on a device with a newer database. Browsers do not reliably expose their IANA release. Choosing a database by guessing its age could make the slot shown to a guest disagree with the slot stored by the host. Rebuild and deploy the application when a new IANA release changes scheduling rules.

Valid observances embedded in an imported calendar's `VTIMEZONE` take priority over named-zone defaults. Explicit UTC instants stay in UTC. An incomplete observance is not silently replaced by an assumed offset.

## Update the bundled rules

1. Watch the [IANA releases](https://data.iana.org/time-zones/releases/) and [time-zone announcements](https://lists.iana.org/hyperkitty/list/tz-announce@iana.org/). Inspect the release's `NEWS` for changed places, dates, aliases and historical corrections.
2. Retrieve the named source archive and its detached signature from IANA. Verify the signature against the release coordinator's trusted signing key before adopting a new version. The current [2026f source](https://data.iana.org/time-zones/releases/tzdata2026f.tar.gz) is pinned by SHA-256 in the generator; it will not accept an archive with different contents.
3. For an update, set `VERSION` and `SHA256` in `scripts/generate-zone-data.py` to the verified release and its digest. Review the explicit UTC coverage window. With Python 3.10+ and `zic` supporting `-r` and `-R`, generate the module, then verify that regenerating produces the same text:

   ```sh
   python3 scripts/generate-zone-data.py /path/to/tzdata2026f.tar.gz
   python3 scripts/generate-zone-data.py /path/to/tzdata2026f.tar.gz --check
   node --test tests/time-zone-data.test.mjs
   npm test
   npm run build
   ```

4. Check both sides of each newly changed transition against the new release. Confirm guest and host views, stored UTC times, calendar exports, local calendar comparisons and unaffected neighboring zones. Test a browser with older rules and the local Worker. Update the version and dates in this guide when they change.

Only the named zone source files and backward links are compiled. The generator reads explicit 64-bit TZif transitions, verifies the offsets with Python's standard-library zone reader, groups identical offset histories and omits designation-only changes. It does not redistribute compiler source, translators' names, abbreviations or a system zoneinfo directory. IANA's time-zone data used here is public domain; localized date text is supplied by the user's runtime. No browser request, account setting or calendar content is needed to read the rules.

## 日期与时区规则

每周开放时间按主办方当地时钟计算；已确认预约按 UTC 保存。更新时区数据不会更改已经约好的实际时刻。手机、电脑、平板和服务器在 2020 年 1 月 1 日至 2040 年 1 月 1 日之前（以 UTC 为界）共用 IANA 2026f 规则。范围之外沿用运行环境自带的历史或预测规则，不把最后一次的时差永久延用。若设备不认识某个新时区，则只能在随附数据的范围内处理它。

数据范围内以软件随附的版本为准。浏览器不能可靠报告底层时区库的版本；当地法规变化时，应更新并部署规则，而不是让不同设备自行猜测。外部日历如自带有效的时区定义，优先按该日历的定义解释事件；UTC 事件仍按其原有时间处理。

维护时，从 IANA 获取并核验带签名的版本归档，更新生成脚本中固定的版本和 SHA-256，运行上述命令，再核对变化日期前后及邻近不受影响的地区。运行网站本身不需要 Python、时区编译器或线上时区服务。

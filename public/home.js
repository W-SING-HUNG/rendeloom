import { $, $$, put, ic, linkButton, kicker } from "./ui.js";
import { reveal, revealWhenVisible, cancelMotion } from "./motion.js";
import { t, localizedLink } from "./i18n.js";

const samples = [
  {
    title: t("周末一起吃饭", "Dinner this weekend"),
    days: [t("周五", "Fri"), t("周六", "Sat"), t("周日", "Sun")],
    times: ["18:30", "19:00", "17:30"],
    choices: [
      [1, 1, 0],
      [2, 1, 1],
      [1, 1, 2],
      [0, 1, 1],
    ],
    tag: t("朋友聚餐", "Friends"),
  },
  {
    title: t("下一次读书会", "Next book club"),
    days: [t("周二", "Tue"), t("周四", "Thu"), t("周六", "Sat")],
    times: ["20:00", "19:30", "14:00"],
    choices: [
      [1, 1, 2],
      [1, 2, 1],
      [1, 0, 2],
      [1, 1, 0],
    ],
    tag: t("兴趣社群", "Communities"),
  },
  {
    title: t("异地小组碰个面", "A remote team catch-up"),
    days: [t("周一", "Mon"), t("周二", "Tue"), t("周三", "Wed")],
    times: ["09:00", "16:00", "17:30"],
    choices: [
      [0, 2, 1],
      [1, 0, 1],
      [2, 1, 1],
      [1, 2, 1],
    ],
    tag: t("跨区团队", "Remote teams"),
  },
];
export const samplePersonLabel = (count) =>
  t(" 人", count === 1 ? " person" : " people");
const cell = (v) =>
  '<span class="mark ' +
  ["no", "yes", "maybe"][v] +
  '" aria-hidden="true">' +
  ic(["no", "check", "maybe"][v], 15) +
  "</span>";
function preview(i = 0) {
  const s = samples[i],
    best = s.times.findIndex((_, k) => s.choices.every((c) => c[k] === 1));
  const labels = [t("可以", "Yes"), t("待定", "Maybe"), t("不方便", "No")],
    values = [1, 2, 0];
  return (
    '<div class="preview-top"><span class="preview-label"><i></i>' +
    t("互动示例", "Interactive example") +
    '</span><span class="number-type">R / 0' +
    (i + 1) +
    '</span></div><div class="paper"><div class="paper-title"><div><span class="paper-meta">' +
    t("时间意向表 · 4 人已回应", "Availability · 4 responses") +
    "</span><h2>" +
    s.title +
    '</h2></div><div class="paper-glyph">' +
    ic("calendar", 25) +
    '</div></div><table class="preview-table"><caption class="sr">' +
    t("4 位参与者的时段意向汇总", "Availability totals for four participants") +
    '</caption><thead><tr><th scope="col">' +
    t("意向", "Response") +
    "</th>" +
    s.times
      .map(
        (time, k) =>
          '<th scope="col" class="' +
          (k === best ? "best" : "") +
          '">' +
          s.days[k] +
          "<small>" +
          time +
          "</small></th>",
      )
      .join("") +
    "</tr></thead><tbody>" +
    labels
      .map(
        (label, j) =>
          '<tr><th scope="row">' +
          cell(values[j]) +
          label +
          "</th>" +
          s.times
            .map((_, k) => {
              const count = s.choices.filter((v) => v[k] === values[j]).length;
              return (
                '<td class="' +
                (k === best ? "best" : "") +
                '"><strong class="matrix-count">' +
                count +
                "</strong><small>" +
                samplePersonLabel(count) +
                "</small></td>"
              );
            })
            .join("") +
          "</tr>",
      )
      .join("") +
    '</tbody></table><div class="match"><span>' +
    ic("check", 15) +
    " " +
    t("全员可以", "Works for everyone") +
    "</span><strong>" +
    s.days[best] +
    " " +
    s.times[best] +
    '</strong></div></div><div class="sample-switch" role="group" aria-label="' +
    t("切换示例场景", "Choose an example") +
    '">' +
    samples
      .map(
        (s, k) =>
          '<button type="button" data-scene="' +
          k +
          '" aria-pressed="' +
          (i === k) +
          '">' +
          s.tag +
          "</button>",
      )
      .join("") +
    "</div>"
  );
}
const products = [
  {
    label: t("多人邀约", "Group polls"),
    role: "GROUP POLLS",
    icon: "group",
    title: t("把不同时间汇在一起", "Find time together"),
    detail: t(
      "朋友、同好、异地团队，从多个候选里找出大家都能参加的时间。",
      "Share a few possible times with friends, communities or remote teams, and find the best fit.",
    ),
    href: "/new",
    action: t("发起邀约", "Create a poll"),
  },
  {
    label: t("系列计划", "Series plans"),
    role: "SERIES PLANS",
    icon: "calendar",
    title: t("让每一次相聚都有安排", "Plan the whole series"),
    detail: t(
      "一组活动、不同日期和共同参与者，一次收集意向，统一管理多场活动。",
      "Collect availability once and coordinate multiple sessions with the same participants.",
    ),
    href: "/series/new",
    action: t("创建系列", "Create a series"),
  },
  {
    label: t("个人预约", "Personal bookings"),
    role: "PERSONAL BOOKINGS",
    icon: "clock",
    title: t("把你的空闲时间开放给别人", "Let people book your time"),
    detail: t(
      "维护每周可用时间、休假日期与预约规则，访客通过专属链接选时段。",
      "Set your hours, exceptions and booking rules. Guests choose an available time from a reusable link.",
    ),
    href: "/appointment-types",
    action: t("创建预约链接", "Create a booking link"),
  },
];
function seriesPreview() {
  return (
    '<div class="preview-top"><span class="preview-label"><i></i>' +
    t("系列计划示意", "Series example") +
    '</span><span class="number-type">R / SERIES</span></div><div class="paper"><div class="paper-title"><div><span class="paper-meta">' +
    t("一个链接 · 多场活动", "One link · multiple sessions") +
    "</span><h2>" +
    t("读书社的三次聚会", "Three book club meetings") +
    '</h2></div><span class="paper-glyph">' +
    ic("calendar", 26) +
    '</span></div><div class="sample-series">' +
    [
      ["01", t("第一场聚会", "Session 1"), t("星期三", "Wednesday"), "18:30"],
      ["02", t("第二场聚会", "Session 2"), t("星期六", "Saturday"), "15:00"],
      ["03", t("第三场聚会", "Session 3"), t("下周三", "Next Wed"), "18:30"],
    ]
      .map(
        ([n, title, day, time]) =>
          '<div class="sample-series-row"><span class="sample-number">' +
          n +
          "</span><strong>" +
          title +
          "</strong><small>" +
          day +
          " " +
          time +
          "</small></div>",
      )
      .join("") +
    '</div><div class="match"><span>' +
    ic("group", 15) +
    " " +
    t("一次收集全部候选意向", "Collect availability once") +
    "</span><strong>" +
    t("计划一目了然", "One clear plan") +
    '</strong></div></div><div class="preview-cta">' +
    linkButton(
      "/series/new",
      t("创建系列计划", "Create a series"),
      "arrow",
      "white",
    ) +
    "</div>"
  );
}
function bookingPreview() {
  const days = t(
    ["周一", "周二", "周三", "周四", "周五", "周六", "周日"],
    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  );
  return (
    '<div class="preview-top"><span class="preview-label"><i></i>' +
    t("个人预约示意", "Booking example") +
    '</span><span class="number-type">R / BOOK</span></div><div class="paper"><div class="paper-title"><div><span class="paper-meta">' +
    t("由工作时间自动生成", "Generated from working hours") +
    "</span><h2>" +
    t("30 分钟交流", "30-minute conversation") +
    '</h2></div><span class="paper-glyph">' +
    ic("clock", 26) +
    '</span></div><div class="sample-week">' +
    days
      .map(
        (d, i) =>
          '<span class="sample-date ' +
          (i === 2 ? "sample-selected" : "") +
          '"><small>' +
          d +
          "</small><strong>" +
          (12 + i) +
          "</strong></span>",
      )
      .join("") +
    '</div><div class="sample-times"><span>09:30 — 10:00</span><span>10:30 — 11:00</span><span>14:30 — 15:00</span><span>15:30 — 16:00</span></div><div class="match"><span>' +
    ic("lock", 15) +
    " " +
    t("避免已约时间冲突", "Avoid double-booking") +
    "</span><strong>" +
    t("链接可重复使用", "Reusable link") +
    '</strong></div></div><div class="preview-cta">' +
    linkButton(
      "/appointment-types",
      t("创建预约链接", "Create a booking link"),
      "arrow",
      "white",
    ) +
    "</div>"
  );
}
function featureSketch(index) {
  if (index === 0) {
    return '<div class="feature-sketch sketch-poll" aria-hidden="true"><div class="sketch-matrix">' +
      Array.from({length: 9}, (_, i) =>
        '<i class="' + (i % 3 === 1 ? "sketch-best" : i === 2 || i === 6 ? "sketch-wait" : "") + '">' +
        ic(i % 3 === 1 || i === 0 || i === 8 ? "check" : i === 2 || i === 6 ? "maybe" : "no", 13) + '</i>'
      ).join("") + '</div></div>';
  }
  if (index === 1) {
    return '<div class="feature-sketch sketch-series" aria-hidden="true"><div class="sketch-sequence"><i>01' + ic("check", 12) + '</i><i>02' + ic("check", 12) + '</i><i>03' + ic("check", 12) + '</i></div></div>';
  }
  return '<div class="feature-sketch sketch-booking" aria-hidden="true"><div class="sketch-slots"><i>' + ic("clock", 14) + '</i><i class="sketch-best">' + ic("check", 15) + '</i><i>' + ic("clock", 14) + '</i></div></div>';
}
let weaveSeen = false;
function weaveIllustration() {
  return '<div class="weave-diagram" aria-hidden="true"><div class="weave-heading"><span>' +
    t("时间交叠示意", "Availability illustration") + '</span><span class="weave-caption">R / 02</span></div>' +
    '<div class="weave-timeline"><div class="weave-axis"><span>17:00</span><span>18:00</span><span>19:00</span><span>20:00</span><span>21:00</span></div>' +
    '<div class="weave-row"><span class="weave-person">A</span><div class="weave-track"><i class="weave-window window-a"></i></div></div>' +
    '<div class="weave-row"><span class="weave-person">B</span><div class="weave-track"><i class="weave-window window-b"></i></div></div>' +
    '<div class="weave-row"><span class="weave-person">C</span><div class="weave-track"><i class="weave-window window-c"></i></div></div></div>' +
    '<div class="weave-result"><span>' + ic("check", 17) + ' ' + t("共同时段", "Shared window") + '</span><strong>19:00–20:00</strong></div></div>';
}
function heroPrimary(feature) {
  return (
    '<a id="hero-start" class="btn primary" href="' +
    feature.href +
    '">' +
    feature.action +
    ic("arrow", 18) +
    "</a>"
  );
}
export function home() {
  put(
    '<section class="wrap hero suite-hero"><div class="hero-copy">' +
      kicker(t("生活与工作的时间安排", "Scheduling for work and life")) +
      "<h1>" +
      t(
        '把时间留给<br><span class="hero-em">想见的人</span><span class="blue-stop">。</span>',
        'Make time for<br><span class="hero-em">what matters.</span>',
      ) +
      "</h1><p>" +
      t(
        "从朋友相聚、系列活动到个人预约。RendeLoom 让你用一套工具找到合适的时间、收集回应，并把安排放进日历。",
        "From dinner with friends to multi-session plans and personal bookings. Find the right time, collect responses, and keep your plans in one calendar.",
      ) +
      '</p><div class="actions" id="hero-actions">' +
      heroPrimary(products[0]) +
      linkButton("/demo", t("试试示例", "Try a group poll"), "right", "quiet") +
      '</div><div class="hero-note">' +
      ic("group", 16) +
      " " +
      t(
        "受邀者无需注册 · 自动转换时区",
        "No account needed for guests · Time zones handled",
      ) +
      '</div><div class="suite-tabs" role="group" aria-label="' +
      t("产品功能预览", "Explore product examples") +
      '">' +
      products
        .map(
          (feature, i) =>
            '<button type="button" data-suite="' +
            i +
            '" aria-pressed="' +
            (i === 0) +
            '">' +
            ic(feature.icon, 17) +
            "<span>" +
            feature.label +
            "</span></button>",
        )
        .join("") +
      '</div></div><div class="blueprint" id="preview">' +
      preview(0) +
      "</div></section>" +
      '<section class="suite-workflow"><div class="wrap"><div class="suite-section-heading"><div>' +
      kicker(t("一个工作台，三种安排", "One workspace, three ways to plan")) +
      "<h2>" +
      t(
        "每种相聚，都有合适的方法。",
        "A better way to bring people together.",
      ) +
      "</h2></div><p>" +
      t(
        "无需把每次讨论、回复和确认散落在不同聊天里。从选择候选到最后定下时间，安排始终在同一个地方。",
        "Keep the conversation, responses and final plan from getting scattered across messages. Your schedule stays in one place.",
      ) +
      '</p></div><div class="suite-features">' +
      products
        .map(
          (f, i) =>
            '<article>' + featureSketch(i) + '<div class="step-cap"><span>0' +
            (i + 1) +
            " / " +
            f.role +
            "</span>" +
            ic(f.icon, 23) +
            "</div><h3>" +
            f.title +
            "</h3><p>" +
            f.detail +
            '</p><a href="' +
            f.href +
            '" class="feature-link">' +
            f.action +
            " " +
            ic("arrow", 16) +
            "</a></article>",
        )
        .join("") +
      "</div></div></section>" +
      '<section class="wrap collaboration-band">' + weaveIllustration() + '<div class="team-story">' +
      kicker(t("从个人到团队", "From solo to team")) +
      "<h2>" +
      t(
        "时间一起安排，<br>协作也井然有序。",
        "Coordinate together.<br>Stay organized.",
      ) +
      "</h2><p>" +
      t(
        "建立自己的工作区，邀请伙伴参与。按团队管理群组邀约与系列计划，成员在相应权限下共同维护安排。",
        "Create a workspace and invite colleagues. Organize group polls and series by team, with roles that define who can view and manage them.",
      ) +
      "</p>" +
      linkButton(
        "/workspaces",
        t("创建或加入工作区", "Create or join a workspace"),
        "right",
        "quiet",
      ) +
      "</div></section>" +
      '<section class="suite-bottom"><div class="wrap"><div><h2>' +
      t("从下一次相聚开始。", "Start with your next get-together.") +
      "</h2><p>" +
      t(
        "先定一个时间，然后再做更多想做的事。",
        "Set a time, then get on with the things you want to do.",
      ) +
      "</p></div>" +
      linkButton("/new", t("开始安排", "Start planning")) +
      "</div></section>",
    t("生活与工作的时间安排", "Scheduling for work and life"),
  );
  const weave = $(".weave-diagram");
  if (weave && !weaveSeen) revealWhenVisible(
    weave, $$(".weave-window, .weave-result svg", weave),
    { kind: "illustration", duration: 240, stagger: 26 },
    () => { weaveSeen = true; },
  );
  let selected = 0;
  const panel = $("#preview");
  function showContent(scene = 0) {
    cancelMotion(panel);
    panel.innerHTML =
      selected === 0
        ? preview(scene)
        : selected === 1
          ? seriesPreview()
          : bookingPreview();
    reveal($(".paper", panel), { kind: "switch" });
  }
  $$("[data-suite]").forEach(
    (b) =>
      (b.onclick = () => {
        selected = Number(b.dataset.suite);
        $$("[data-suite]").forEach((x) =>
          x.setAttribute("aria-pressed", x === b),
        );
        const action = $("#hero-start");
        action.href = products[selected].href;
        action.innerHTML = products[selected].action + ic("arrow", 18);
        showContent();
      }),
  );
  panel.onclick = (e) => {
    const b = e.target.closest("[data-scene]");
    if (!b || selected !== 0) return;
    const i = Number(b.dataset.scene);
    showContent(i);
    $('[data-scene="' + i + '"]', panel)?.focus({ preventScroll: true });
  };
}

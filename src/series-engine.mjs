/**
 * A deterministic, exact combinatorial search under a documented objective.
 * Maximize minimum confirmed coverage (leximin) after necessary-person conflicts.
 * All time intervals are half-open; touching sessions do not overlap.
 */
export function chooseSeries(slots, people, count, duration) {
  // An unanswered option is not a vote against or for a session.
  // Compare recommendations only when every existing respondent has chosen.
  const valid = new Set(["yes", "maybe", "no"]);
  const ordered = slots.filter(slot => people.every(person => valid.has(person.choices[slot.id]))).sort(
    (a, b) =>
      Date.parse(a.start) - Date.parse(b.start) || a.id.localeCompare(b.id),
  );
  if (
    !Number.isInteger(count) ||
    count < 2 ||
    count > 5 ||
    slots.length > 18 ||
    people.length > 80
  )
    return null;
  const n = ordered.length,
    p = people.length,
    start = ordered.map((x) => Date.parse(x.start)),
    span = duration * 60000;
  const next = start.map((v, i) => {
    let j = i + 1;
    while (j < n && start[j] < v + span) j++;
    return j;
  });
  const matrix = ordered.map((s) =>
    people.map((b) =>
      b.choices[s.id] === "yes" ? 2 : b.choices[s.id] === "maybe" ? 1 : 0,
    ),
  );
  const yesPerPerson = new Uint8Array(p);
  const necessary = people.map((b) => !!b.required);
  const stats = matrix.map((col) => {
    let requiredNo = 0,
      requiredMaybe = 0,
      no = 0,
      yes = 0;
    for (let i = 0; i < p; i++) {
      const v = col[i];
      if (v === 0) {
        no++;
        if (necessary[i]) requiredNo++;
      } else if (v === 1) {
        if (necessary[i]) requiredMaybe++;
      } else yes++;
    }
    return [requiredNo, requiredMaybe, no, yes];
  });
  const choice = [];
  let best = null,
    score = null,
    combinations = 0;
  const better = (a, b) => {
    if (!b) return true;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return a[i] < b[i];
    }
    return false;
  };
  function visit(i, rn, rm, no, yes) {
    const remaining = count - choice.length;
    if (!remaining) {
      combinations++;
      const histogram = Array(count + 1).fill(0);
      for (const yesCount of yesPerPerson) histogram[yesCount]++;
      const s = [rn, rm, ...histogram.slice(0, count), no, -yes];
      if (better(s, score)) {
        score = s;
        best = [...choice];
      }
      return;
    }
    for (let at = i; at <= n - remaining; at++) {
      const col = matrix[at],
        st = stats[at];
      if (
        score &&
        (rn + st[0] > score[0] ||
          (rn + st[0] === score[0] && rm + st[1] > score[1]))
      )
        continue;
      choice.push(at);
      for (let j = 0; j < p; j++) if (col[j] === 2) yesPerPerson[j]++;
      visit(next[at], rn + st[0], rm + st[1], no + st[2], yes + st[3]);
      for (let j = 0; j < p; j++) if (col[j] === 2) yesPerPerson[j]--;
      choice.pop();
    }
  }
  visit(0, 0, 0, 0, 0);
  if (!best) return null;
  const ids = best.map((i) => ordered[i].id);
  return {
    ...seriesStats(slots, people, ids, duration),
    evaluated: combinations,
  };
}
export function seriesStats(slots, people, ids, duration) {
  const ordered = ids
    .map((id) => slots.find((s) => s.id === id))
    .sort(
      (a, b) =>
        Date.parse(a.start) - Date.parse(b.start) || a.id.localeCompare(b.id),
    );
  const histogram = Array(ids.length + 1).fill(0);
  let totalYes = 0,
    totalNo = 0,
    requiredNo = 0,
    requiredMaybe = 0,
    totalUnanswered = 0,
    requiredUnanswered = 0;
  const perSession = ordered.map((s) => {
    let yes = 0,
      no = 0,
      maybe = 0,
      rn = 0,
      rm = 0,
      unanswered = 0, ru = 0;
    for (const b of people) {
      const v = b.choices[s.id];
      if (v === "yes") yes++;
      else if (v === "maybe") {
        maybe++;
        if (b.required) rm++;
      } else if (v === "no") {
        no++;
        if (b.required) rn++;
      } else {
        unanswered++;
        if (b.required) ru++;
      }
    }
    totalYes += yes;
    totalNo += no;
    requiredNo += rn;
    requiredMaybe += rm;
    totalUnanswered += unanswered;
    requiredUnanswered += ru;
    return { id: s.id, yes, maybe, no, unanswered, requiredNo: rn, requiredMaybe: rm, requiredUnanswered: ru };
  });
  const coverage = people.map((b) => {
    const yes = ids.filter((id) => b.choices[id] === "yes").length;
    const possible = ids.filter(id => b.choices[id] === "yes" || b.choices[id] === "maybe").length;
    const unanswered = ids.filter(id => !["yes", "maybe", "no"].includes(b.choices[id])).length;
    histogram[yes]++;
    return { id: b.id, yes, possible, unanswered };
  });
  return {
    slotIds: ordered.map((s) => s.id),
    perSession,
    histogram,
    coverage,
    totalYes,
    totalNo,
    requiredNo,
    requiredMaybe,
    totalUnanswered,
    requiredUnanswered,
    allCovered: histogram[0] === 0,
    nonOverlapping: ordered.every(
      (s, i) =>
        !i ||
        Date.parse(s.start) >=
          Date.parse(ordered[i - 1].start) + duration * 60000,
    ),
  };
}

/**
 * A deterministic, exact combinatorial search under a documented objective.
 * Maximize minimum confirmed coverage (leximin) after necessary-person conflicts.
 * All time intervals are half-open; touching sessions do not overlap.
 */
export function chooseSeries(slots, people, count, duration) {
  if (
    !Number.isInteger(count) ||
    count < 2 ||
    count > 5 ||
    slots.length > 18 ||
    people.length > 80
  )
    return null;
  const p = people.length;
  function summarize(slot) {
    let requiredNo = 0, requiredMaybe = 0, no = 0;
    const confirmed = [], missed = [];
    for (let j = 0; j < p; j++) {
      const person = people[j], vote = person.choices[slot.id];
      if (vote === "yes") {
        confirmed.push(j);
      } else if (vote === "no" || vote === "maybe") {
        missed.push(j);
        if (vote === "no") {
          no++;
          if (person.required) requiredNo++;
        } else if (person.required) requiredMaybe++;
      } else {
        // Compare only options on which every respondent cast a vote.
        return null;
      }
    }
    return {id: slot.id, start: Date.parse(slot.start), requiredNo, requiredMaybe,
      no, yes: confirmed.length, confirmed, missed};
  }
  const ordered = slots.map(summarize).filter(Boolean)
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const n = ordered.length, span = duration * 60000;
  if (n < count) return null;
  const next = ordered.map((slot, i) => {
    let j = i + 1;
    while (j < n && ordered[j].start < slot.start + span) j++;
    return j;
  });
  // At a complete choice, confirmed sessions = count - non-confirmed sessions.
  // Track whichever set is smaller over the ballot; uniformly confirmed or
  // uniformly unconfirmed ballots need no per-person updates during search.
  const totalConfirmed = ordered.reduce((sum, slot) => sum + slot.yes, 0);
  const trackMisses = totalConfirmed > n * p / 2;
  const movedPeople = ordered.map(slot => trackMisses ? slot.missed : slot.confirmed);
  // With misses, start each participant in the full-coverage bin and move
  // down for each miss. Bins only represent final coverage at full depth.
  const initialBin = trackMisses ? count : 0;
  const direction = trackMisses ? -1 : 1;
  const personBin = new Uint8Array(p).fill(initialBin);
  const bins = new Uint8Array(count + 1);
  bins[initialBin] = p; // at most 80 participants
  function move(indexes, delta) {
    for (const j of indexes) {
      const from = personBin[j];
      const to = from + delta;
      personBin[j] = to;
      bins[from]--;
      bins[to]++;
    }
  }
  const choice = [];
  let best = null, score = null, combinations = 0;
  function improves(rn, rm, no, yes) {
    if (!score) return true;
    if (rn !== score.rn) return rn < score.rn;
    if (rm !== score.rm) return rm < score.rm;
    // Once the first count bins agree, the last follows from the group size.
    for (let k = 0; k < count; k++)
      if (bins[k] !== score.bins[k]) return bins[k] < score.bins[k];
    if (no !== score.no) return no < score.no;
    return yes > score.yes; // retain the first chronological choice on ties
  }
  function visit(i, rn, rm, no, yes) {
    const remaining = count - choice.length;
    if (!remaining) {
      combinations++;
      if (improves(rn, rm, no, yes)) {
        score = { rn, rm, bins: bins.slice(), no, yes };
        best = [...choice];
      }
      return;
    }
    for (let at = i; at <= n - remaining; at++) {
      const st = ordered[at];
      if (
        score &&
        (rn + st.requiredNo > score.rn ||
          (rn + st.requiredNo === score.rn && rm + st.requiredMaybe > score.rm))
      )
        continue;
      choice.push(at);
      move(movedPeople[at], direction);
      visit(next[at], rn + st.requiredNo, rm + st.requiredMaybe, no + st.no, yes + st.yes);
      move(movedPeople[at], -direction);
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

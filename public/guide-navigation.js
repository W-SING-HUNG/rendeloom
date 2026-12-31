// The whole guide, including its links and questions, remains available without JavaScript.
const index = document.querySelector(".jump");
const toggle = index.querySelector(".guide-toggle");
const panel = document.getElementById("guide-links");
const layout = index.closest(".guide-layout");
const narrow = matchMedia("(max-width: 47.99rem)");
const links = [...panel.querySelectorAll('ol a[href^="#"]')];
const chapters = links.map(link => document.getElementById(link.hash.slice(1)));
const labels = links.map(link => link.lastChild.textContent.trim());
const languages = [...document.querySelectorAll("a[hreflang]")];
const languagePaths = languages.map(link => link.getAttribute("href").split("#", 1)[0]);
const details = [...document.querySelectorAll(".chapter details[id]")];
let active = -1, frame = 0, readingIntent = null, menuReading = null;
const historyKey = "guideReadingPosition";

function currentPosition(link) {
  const id = link.hash.slice(1);
  const target = document.getElementById(id);
  if (!target) return null;
  const nominalTop = narrow.matches ? toggle.offsetHeight + 28 : 36;
  const top = target.getBoundingClientRect().top;
  return {id, top:Math.min(nominalTop, top)};
}
for (const link of languages) {
  link.addEventListener("click", event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button > 0) return;
    const saved = toggle.getAttribute("aria-expanded") === "true" ? menuReading : currentPosition(link);
    if (saved) history.replaceState({...history.state, [historyKey]:saved}, "");
  });
}
function closeMenu() {
  toggle.setAttribute("aria-expanded", "false");
  panel.hidden = narrow.matches;
}
function viewportChanged() {
  toggle.hidden = !narrow.matches;
  closeMenu();
  index.classList.add("enhanced");
  readPosition();
}
function readPosition() {
  frame = 0;
  const stickyHeight = narrow.matches ? toggle.offsetHeight + 2 : 0;
  if (narrow.matches && stickyHeight > 0) index.style.setProperty("--guide-height", stickyHeight + "px");
  index.classList.toggle("pinned", narrow.matches && index.getBoundingClientRect().top <= 0 && layout.getBoundingClientRect().bottom > stickyHeight);
  // Opening or scrolling the compact index can move the viewport even though
  // the reader has not left the chapter. Keep all link destinations stable.
  if (toggle.getAttribute("aria-expanded") === "true") return;
  const top = narrow.matches ? toggle.getBoundingClientRect().height + 36 : 56;
  let selected = 0;
  for (let i = 1; i < chapters.length; i++) {
    if (chapters[i].getBoundingClientRect().top > top) break;
    selected = i;
  }
  const atEnd = Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight - 2;
  if (atEnd) selected = chapters.length - 1;
  if (readingIntent) {
    const box = readingIntent.getBoundingClientRect();
    const chapter = readingIntent.closest(".chapter");
    // Near the end of an article the browser cannot always put an anchor
    // at the top. A question opened by the reader remains their destination.
    const explicitAnswer = readingIntent.matches("details[open]");
    if (chapter && box.bottom > top && box.top < (explicitAnswer || atEnd ? innerHeight : top + 35)) {
      selected = chapters.indexOf(chapter);
    } else {
      readingIntent = null;
    }
  }
  if (selected !== active) {
    active = selected;
    links.forEach((link, i) => i === active ? link.setAttribute("aria-current", "location") : link.removeAttribute("aria-current"));
    toggle.querySelector("strong").textContent = labels[active];
  }
  const target = readingIntent || chapters[active];
  const inReadingArea = location.hash || document.querySelector(".hero").getBoundingClientRect().bottom < top;
  for (let i = 0; i < languages.length; i++) {
    const href = languagePaths[i] + (inReadingArea ? "#" + target.id : "");
    if (languages[i].getAttribute("href") !== href) languages[i].setAttribute("href", href);
  }
}
function queueRead() {
  if (!frame) frame = requestAnimationFrame(readPosition);
}
toggle.addEventListener("click", () => {
  const open = toggle.getAttribute("aria-expanded") !== "true";
  if (open) menuReading = currentPosition(languages[0]);
  toggle.setAttribute("aria-expanded", String(open));
  panel.hidden = !open;
});
index.addEventListener("keydown", event => {
  if (event.key === "Escape" && narrow.matches && !panel.hidden) {
    event.preventDefault();
    closeMenu();
    toggle.focus({preventScroll:true});
  }
});
index.addEventListener("focusout", event => {
  if (narrow.matches && event.relatedTarget && !index.contains(event.relatedTarget)) closeMenu();
});
document.addEventListener("pointerdown", event => {
  if (narrow.matches && !index.contains(event.target)) closeMenu();
}, {passive:true});
links.forEach((link, i) => {
  link.addEventListener("click", event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button > 0) return;
    closeMenu();
    readingIntent = chapters[i];
    chapters[i].focus({preventScroll:true});
    // Native links preserve reload, link copying, and back/forward history.
  });
});
function revealFragment() {
  const target = document.getElementById(location.hash.slice(1));
  if (target?.closest(".chapter")) readingIntent = target;
  if (target?.matches(".chapter details[id]")) {
    target.open = true;
    target.scrollIntoView({block:"start",behavior:"instant"});
  }
  readPosition();
  queueRead();
}
for (const d of details) {
  d.addEventListener("toggle", () => {
    if (d.open) readingIntent = d;
    else if (readingIntent === d) readingIntent = null;
    queueRead();
  });
}
window.addEventListener("pageshow", event => {
  const saved = history.state?.[historyKey];
  if (!saved || !(event.persisted || performance.getEntriesByType("navigation")[0]?.type === "back_forward")) return;
  const target = document.getElementById(saved.id);
  if (!target?.closest(".chapter") || !Number.isFinite(saved.top)) return;
  // Native history may remember the scroll used to focus a link inside the
  // index. Restore the reading position that preceded choosing a language.
  closeMenu();
  if (target.matches("details")) target.open = true;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    readingIntent = target;
    window.scrollBy({top:target.getBoundingClientRect().top-saved.top,behavior:"instant"});
    readPosition();
    const next = {...history.state}; delete next[historyKey]; history.replaceState(next,"");
  }));
});
narrow.addEventListener("change", viewportChanged);
window.addEventListener("scroll", queueRead, {passive:true});
window.addEventListener("resize", queueRead, {passive:true});
window.addEventListener("hashchange", revealFragment);
viewportChanged();
revealFragment();

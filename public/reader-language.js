// Direct language-specific reading pages remember the language they display.
try {
  const lang = document.documentElement.lang === "en" ? "en" : "zh-CN";
  localStorage.setItem("rendeloom-language", lang);
} catch {}

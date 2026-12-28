# Motion system · 动效系统

RendeLoom uses short, context-specific motion to make state changes visible. The application commits content, accessibility state, and focus immediately; motion is an enhancement of that completed change.

## Runtime

| Interaction | Engine | Default motion |
| --- | --- | --- |
| Page entry / 页面进入 | Web Animations API | 220 ms, slight vertical reveal |
| Product sample / 示例切换 | Web Animations API | 180 ms |
| Calendar indicator / 日历标记 | Web Animations API | 125 ms |
| Confirmed response / 已记录回应、预约更新 | Motion Mini, with native fallback | 240 ms |
| Explicit compact navigation / 紧凑菜单展开 | Motion Mini sequence, with native fallback | 180 ms, 22 ms stagger, opacity only |
| Disclosure and booking step / 披露资料、预约步骤 | Motion Mini sequence or a single Mini effect, with native fallback | 180–200 ms |
| Explicit available-hour selection / 可约小时选择 | Motion Mini sequence, with native fallback | Context labels only; adjacent navigation uses native feedback |
| Availability illustration / 时间交叠示意 | Motion Mini, with native fallback | 240 ms per element, 26 ms stagger, opacity only |

A shared cubic-bezier curve `(.22, 1, .36, 1)` provides a smooth deceleration. Frequent navigation, calendar changes and sample switches use native animation. The self-hosted Motion Mini runtime also coordinates explicit low-frequency details and menu transitions using its `animateSequence` export, and individual confirmations using its `animate` export. The booking step and calendar disclosure effects operate on small contextual summaries rather than focused form controls. The compact navigation groups use opacity only; their hit targets are not repositioned. The three time windows retain their actual positions and widths during the illustration.

The runtime loads the optional library from the same origin, using browser idle scheduling where available. Content, focus, keyboard controls and form behavior do not wait for it. Animation is limited to six elements per group and twelve concurrent elements, with at most a short stagger. A repeated interaction cancels its earlier effect; navigation cancels detached content and its pending illustration observer. A change to the operating system’s reduced-motion setting cancels in-flight effects. Hidden tabs and pages being left release active animation resources.

## Dependency and license

The byte-identical upstream file `public/vendor/motion-mini-15.0.3.js` comes from `framer-motion@15.0.3/dist/dom-mini.js`, the Motion Mini distribution. It is 13,184 bytes, about 5.1 KB gzip, before HTTP headers. The exact packages, registry integrity values and SHA-256 are recorded in [motion-mini.json](../public/vendor/motion-mini.json); the full MIT notices are in [LICENSE-motion-mini.txt](../public/vendor/LICENSE-motion-mini.txt). Other Motion modules and React are not required by the website. This asset is built and served locally, without a public CDN.

The animation layer is `public/motion.js`; CSS controls dialogs and immediate input feedback. Design references: [Motion animate](https://motion.dev/docs/animate), [W3C WCAG 2.2 animation from interactions](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html), [Web Animations](https://www.w3.org/TR/web-animations-1/), [Motion timelines](https://motion.dev/docs/timeline-sequences), [Apple Motion guidance](https://developer.apple.com/design/human-interface-guidelines/motion), and [responsive interaction guidance](https://web.dev/articles/inp). The timings and concurrency budget are RendeLoom product choices, not universal accessibility requirements.

## Verify · 验证

```sh
node --test tests/motion.test.mjs
# With Python Playwright and a local Chromium or Chrome:
CHROME_BIN=/path/to/chromium python scripts/check-motion.py
CHROME_BIN=/path/to/chromium python scripts/check-motion-sequence.py
```

The isolated browser tests use desktop, tablet and phone-sized input profiles in Chinese and English. It covers real local Motion Mini execution, opacity-only illustration with one-shot behavior, normal native state changes, focus, reduction of motion, unavailable module fallback, confirmation after a persisted anonymous response, actual Mini sequences on compact navigation and explicit mobile disclosures, and the immediate form focus of a public booking step. The production design prioritizes responsive, readable and keyboard-operable states over elaborate movement.

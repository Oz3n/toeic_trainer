/* ===========================================================
   RULES ARE LOADED FROM ./data/manifest.json
   Supports full rule files + multiple batch files per rule
   (e.g., data/batches/time-markers-001.json, -002.json).
   =========================================================== */
let RULES = {};
let PART6_PACKS = [];
let rulesStatus = "loading"; // "loading" | "ready" | "error"
let rulesErrorMsg = "";
const RULES_CACHE_KEY = "toeicRulesCache_v2";

// ---- TOEIC Sections Registry (Parts 1–7) ----
const TOEIC_PARTS = [
  { id: "part1", section: "listening", shortKey: "part1Short", nameKey: "part1Name", status: "soon", exerciseType: "listening" },
  { id: "part2", section: "listening", shortKey: "part2Short", nameKey: "part2Name", status: "soon", exerciseType: "listening" },
  { id: "part3", section: "listening", shortKey: "part3Short", nameKey: "part3Name", status: "soon", exerciseType: "listening" },
  { id: "part4", section: "listening", shortKey: "part4Short", nameKey: "part4Name", status: "soon", exerciseType: "listening" },
  { id: "part5", section: "reading",   shortKey: "part5Short", nameKey: "part5Name", status: "active", exerciseType: "single_blank" },
  { id: "part6", section: "reading",   shortKey: "part6Short", nameKey: "part6Name", status: "ready", exerciseType: "text_completion" },
  { id: "part7", section: "reading",   shortKey: "part7Short", nameKey: "part7Name", status: "soon", exerciseType: "reading_comp" }
];

let activePart = "part5";
let part6Session = null; // { packIdx, passageIdx, answers: { [blankId]: { pick, ok } } }

// ---- Theme (auto / light / dark) ----
function getTheme() {
  try {
    const val = localStorage.getItem("toeicTheme");
    return (val === "light" || val === "dark") ? val : "auto";
  } catch (e) {
    return "auto";
  }
}

function applyTheme(theme) {
  const clean = (theme === "light" || theme === "dark") ? theme : "auto";
  if (clean === "auto") {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = clean;
  }
}

function setTheme(theme) {
  const clean = (theme === "light" || theme === "dark") ? theme : "auto";
  try {
    localStorage.setItem("toeicTheme", clean);
  } catch (e) {}
  applyTheme(clean);
  rerenderInPlace();
}

// ---- Micro-interaction state ----
let lastRenderedView = null;
let lastAnsweredView = null;
let lastSessionPct = 0;
let lastToggledFav = null;
let lastSessionQuestionIdx = null;
let animateHomeCards = true;
let ruleModalOpen = false;
let ruleModalCloseTimer = null;

function prefersReducedMotion() {
  try {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch (e) {
    return false;
  }
}

function viewStageHtml(content, viewKey, isSession = false) {
  const shouldAnimate = !prefersReducedMotion() && lastRenderedView !== viewKey;
  lastRenderedView = viewKey;
  const cls = ["view-stage"];
  if (shouldAnimate) cls.push("view-enter");
  if (isSession) cls.push("is-session");
  return `<main class="${cls.join(" ")}">${content}</main>`;
}

// ---- Rule Modal Popup (blur backdrop, Escape closes modal without quitting session) ----
function openRuleModal(ruleName) {
  const root = document.getElementById("modalRoot");
  if (!root || !RULES[ruleName]) return;
  if (ruleModalCloseTimer) {
    clearTimeout(ruleModalCloseTimer);
    ruleModalCloseTimer = null;
  }
  const bodyHtml = t("translateRuleNote", RULES[ruleName].full || RULES[ruleName].tip);
  root.innerHTML = `<div class="modal-backdrop" id="ruleModalBackdrop" onclick="if(event.target===this) closeRuleModal()">
    <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="ruleModalTitle">
      <div class="modal-header">
        <div class="modal-title-wrap">
          <span class="part-eyebrow">${t("rulesPageHeading")}</span>
          <h3 id="ruleModalTitle" class="modal-title">${ruleName}</h3>
        </div>
        <button class="modal-close-btn" onclick="closeRuleModal()" aria-label="${t("closeModalAria")}">×</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
    </div>
  </div>`;
  ruleModalOpen = true;
  document.body.classList.add("modal-open");
  if (prefersReducedMotion()) {
    const bd = document.getElementById("ruleModalBackdrop");
    if (bd) bd.classList.add("is-open");
  } else {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const bd = document.getElementById("ruleModalBackdrop");
        if (bd) bd.classList.add("is-open");
      });
    });
  }
}

function closeRuleModal() {
  if (!ruleModalOpen) return;
  ruleModalOpen = false;
  document.body.classList.remove("modal-open");
  const root = document.getElementById("modalRoot");
  const bd = document.getElementById("ruleModalBackdrop");
  if (!root) return;
  if (!bd || prefersReducedMotion()) {
    root.innerHTML = "";
    return;
  }
  bd.classList.remove("is-open");
  ruleModalCloseTimer = setTimeout(() => {
    if (!ruleModalOpen && root) root.innerHTML = "";
    ruleModalCloseTimer = null;
  }, 190);
}

// ---- Celebration Confetti Canvas (subtle, auto-cleans) ----
function launchCelebrationConfetti() {
  if (prefersReducedMotion()) return;
  const existing = document.querySelector(".celebration-canvas");
  if (existing) existing.remove();
  const canvas = document.createElement("canvas");
  canvas.className = "celebration-canvas";
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  document.body.appendChild(canvas);

  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const colors = ["#2563eb", "#3b82f6", "#eab308", "#22c55e", "#60a5fa", "#f59e0b"];
  const count = 48;
  const particles = Array.from({ length: count }, (_, idx) => {
    const spread = (Math.random() - 0.5) * 0.9;
    const angle = -Math.PI / 2 + spread;
    const speed = 6 + Math.random() * 8;
    return {
      x: w * (0.28 + Math.random() * 0.44),
      y: h * 0.24,
      vx: Math.cos(angle) * speed * (idx % 2 === 0 ? 1 : 0.85),
      vy: Math.sin(angle) * speed - Math.random() * 2,
      size: 4 + Math.random() * 5,
      color: colors[idx % colors.length],
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.22,
      gravity: 0.22 + Math.random() * 0.08,
      alpha: 1,
      shape: idx % 3 === 0 ? "circle" : "rect"
    };
  });

  const duration = 2000;
  const t0 = performance.now();
  function frame(now) {
    const elapsed = now - t0;
    const progress = elapsed / duration;
    ctx.clearRect(0, 0, w, h);
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.gravity;
      p.vx *= 0.99;
      p.rot += p.vrot;
      p.alpha = Math.max(0, 1 - Math.max(0, (progress - 0.55) / 0.45));
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === "circle") {
        ctx.beginPath();
        ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
      }
      ctx.restore();
    }
    if (progress < 1) {
      requestAnimationFrame(frame);
    } else {
      canvas.remove();
    }
  }
  requestAnimationFrame(frame);
}

function selectToeicPart(partId) {
  const def = TOEIC_PARTS.find(p => p.id === partId);
  if (!def || def.status === "soon") return;
  closeRuleModal();
  activePart = def.id;
  list = null;
  part6Session = null;
  accountMenuOpen = false;
  scrollPositions.home = 0;
  animateHomeCards = true;
  home(false);
}

function toeicNavHtml() {
  const renderGroup = (sectionKey, labelKey) => {
    const items = TOEIC_PARTS.filter(p => p.section === sectionKey);
    const pills = items.map(p => {
      const isSoon = p.status === "soon";
      const isActive = activePart === p.id;
      const cls = ["toeic-part-btn"];
      if (isActive) cls.push("is-active");
      if (p.status === "ready") cls.push("is-ready");
      if (isSoon) cls.push("is-soon");
      const badge = isSoon
        ? `<span class="part-badge part-badge-soon">${t("badgeSoon")}</span>`
        : (p.id === "part6" && PART6_PACKS.length === 0
            ? `<span class="part-badge part-badge-ready">${t("badgeReady")}</span>`
            : "");
      const title = `${t(p.shortKey)} — ${t(p.nameKey)}${isSoon ? ` (${t("badgeSoon")})` : ""}`;
      if (isSoon) {
        return `<button class="${cls.join(" ")}" disabled title="${title}" aria-disabled="true">
          <span class="part-code">${t(p.shortKey)}</span>
          <span class="part-name">${t(p.nameKey)}</span>
          ${badge}
        </button>`;
      }
      return `<button class="${cls.join(" ")}" onclick="selectToeicPart('${p.id}')" title="${title}" aria-current="${isActive ? "page" : "false"}">
        <span class="part-code">${t(p.shortKey)}</span>
        <span class="part-name">${t(p.nameKey)}</span>
        ${badge}
      </button>`;
    }).join("");
    return `<div class="toeic-nav-group">
      <span class="toeic-nav-label">${t(labelKey)}</span>
      <div class="toeic-nav-pills">${pills}</div>
    </div>`;
  };
  return `<nav class="toeic-nav" aria-label="TOEIC Sections">
    ${renderGroup("listening", "sectionListening")}
    ${renderGroup("reading", "sectionReading")}
  </nav>`;
}

// ---- Part 6 (Text Completion) Normalization & Engine Skeleton ----
function normalizePart6Pack(data, slug) {
  const packId = (data && typeof data.id === "string" && data.id.trim()) ? data.id.trim() : slug;
  const title = (data && typeof data.title === "string" && data.title.trim()) ? data.title.trim() : slug;
  const passages = Array.isArray(data?.passages) ? data.passages.map((p, pIdx) => ({
    id: (p && typeof p.id === "string" && p.id.trim()) ? p.id.trim() : `${packId}_p${pIdx + 1}`,
    type: (p && typeof p.type === "string") ? p.type : "email",
    title: (p && typeof p.title === "string") ? p.title : `Passage ${pIdx + 1}`,
    text: (p && typeof p.text === "string") ? p.text : "",
    blanks: Array.isArray(p?.blanks) ? p.blanks.map((b, bIdx) => ({
      id: (b && typeof b.id === "string" && b.id.trim()) ? b.id.trim() : `${packId}_p${pIdx + 1}_b${bIdx + 1}`,
      num: Number.isFinite(Number(b?.num)) ? Number(b.num) : bIdx + 1,
      a: String(b?.a ?? ""),
      w: Array.isArray(b?.w) ? b.w.slice(0, 3).map(x => String(x ?? "")) : [],
      why: String(b?.why ?? "")
    })) : []
  })) : [];
  return { id: packId, title, passages };
}

function renderPart6HomeHtml() {
  if (!PART6_PACKS.length) {
    return `<section class="part6-card">
      <div class="part6-card-head">
        <div>
          <div class="part-eyebrow">${t("sectionReading")} · ${t("part6Short")}</div>
          <h2 class="part-heading">${t("part6Title")}</h2>
        </div>
        <span class="part-badge part-badge-ready part-badge-lg">${t("badgeReady")}</span>
      </div>
      <p class="part-subtitle">${t("part6Subtitle")}</p>
      <div class="part6-empty-box">
        <h3>${t("part6EmptyHeading")}</h3>
        <p>${t("part6EmptyDesc")}</p>
        <ul class="part6-features">
          <li>${t("part6Feature1")}</li>
          <li>${t("part6Feature2")}</li>
          <li>${t("part6Feature3")}</li>
        </ul>
      </div>
      <div class="part6-preview">
        <div class="part6-preview-label">${t("part6PreviewLabel")}</div>
        <div class="part6-preview-subject">${t("part6PreviewSubject")}</div>
        <p class="part6-preview-body">${t("part6PreviewBody").replace(/\[([1-4])\]/g, '<span class="blank-chip">[$1]</span>')}</p>
      </div>
      <div class="part6-actions">
        <button class="home-pill-btn" onclick="selectToeicPart('part5')">${t("backToPart5Btn")}</button>
      </div>
    </section>`;
  }

  return `<section class="part6-card">
    <div class="part6-card-head">
      <div>
        <div class="part-eyebrow">${t("sectionReading")} · ${t("part6Short")}</div>
        <h2 class="part-heading">${t("part6Title")}</h2>
      </div>
    </div>
    <p class="part-subtitle">${t("part6Subtitle")}</p>
    <div class="part6-pack-list">
      ${PART6_PACKS.map((pack, idx) => `<div class="card">
        <div class="card-main">
          <div class="card-info">
            <b class="card-title">${pack.title}</b>
            <small>${t("part6PassageMeta", pack.passages.length)}</small>
          </div>
          <button class="main rec-go-btn" onclick="startPart6(${idx})">${t("part6StartPackBtn")}</button>
        </div>
      </div>`).join("")}
    </div>
    <div class="part6-actions">
      <button class="home-pill-btn" onclick="selectToeicPart('part5')">${t("backToPart5Btn")}</button>
    </div>
  </section>`;
}

function startPart6(packIdx) {
  const pack = PART6_PACKS[packIdx];
  if (!pack || !pack.passages.length) return;
  activePart = "part6";
  list = null;
  part6Session = { packIdx, passageIdx: 0, answers: {} };
  showPart6(0);
}

function answerPart6Blank(passageIdx, blankIdx, choiceVal) {
  if (!part6Session) return;
  const pack = PART6_PACKS[part6Session.packIdx];
  const passage = pack && pack.passages[passageIdx];
  const blank = passage && passage.blanks[blankIdx];
  if (!blank || part6Session.answers[blank.id]) return;
  const ok = choiceVal === blank.a;
  part6Session.answers[blank.id] = { pick: choiceVal, ok };
  syncQuestionStatRow(blank.id, [1, ok ? 1 : 0, ok ? 1 : 0, [ok ? 1 : 0]]);
  showPart6(passageIdx);
}

function showPart6(passageIdx) {
  if (!part6Session) return home(false);
  const pack = PART6_PACKS[part6Session.packIdx];
  if (!pack || !pack.passages[passageIdx]) {
    part6Session = null;
    return home(false);
  }
  part6Session.passageIdx = passageIdx;
  currentViewName = "session";
  const passage = pack.passages[passageIdx];
  const renderedPassage = passage.text.replace(/\[([1-4])\]/g, '<span class="blank-chip">[$1]</span>');
  const blanksHtml = passage.blanks.map((b, bIdx) => {
    const ans = part6Session.answers[b.id];
    const choices = [b.a, ...b.w];
    return `<div class="part6-blank-block">
      <div class="part6-blank-title">[${b.num}]</div>
      <div class="part6-blank-opts">
        ${choices.map((c, cIdx) => {
          const safe = encodeURIComponent(c);
          let cls = "opt";
          if (ans) cls += c === b.a ? " ok" : (c === ans.pick ? " ko" : "");
          return `<button class="${cls}"${ans ? " disabled" : ""} onclick="answerPart6Blank(${passageIdx}, ${bIdx}, decodeURIComponent('${safe}'))"><span class="opt-key">${cIdx + 1}</span><span class="opt-text">${c}</span></button>`;
        }).join("")}
      </div>
      ${ans && b.why ? `<div class="why reveal-up">${b.why}</div>` : ""}
    </div>`;
  }).join("");

  const hasNext = passageIdx + 1 < pack.passages.length;
  const navHtml = `<div class="part6-actions">
    <button class="home-pill-btn" onclick="selectToeicPart('part6')">${t("homeBtn")}</button>
    ${hasNext ? `<button class="main rec-go-btn" onclick="showPart6(${passageIdx + 1})">${t("nextStepBtn")}</button>` : ""}
  </div>`;

  $.innerHTML = topHeaderHtml() + accountPanelsHtml() + viewStageHtml(`
    <div class="session-hud">
      <div class="session-meta-top">
        <span class="session-rule-block">${pack.title} · ${passage.title}</span>
        <span class="session-bar-count">${passageIdx + 1}/${pack.passages.length}</span>
      </div>
    </div>
    <article class="part6-passage-card">
      <p class="part6-preview-body">${renderedPassage}</p>
    </article>
    ${blanksHtml}
    ${navHtml}
  `, `part6:${pack.id}:${passageIdx}`, true);
}

function extractRuleSlugFromPath(filePath) {
  const filename = (filePath || "").split("/").pop().replace(/\.json$/i, "");
  return filename.replace(/(?:[-_](?:batch[-_]?)?\d+)$/i, "") || filename;
}

function normalizeRuleKey(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function naturalPathCompare(a, b) {
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

function isBatchEntry(filePath, payload) {
  if (payload && typeof payload.type === "string") {
    const t = payload.type.toLowerCase();
    if (t === "batch") return true;
    if (t === "full" || t === "rule") return false;
  }
  return /(?:^|\/)batches\//i.test(filePath) || /(?:[-_](?:batch[-_]?)?\d+)\.json$/i.test(filePath);
}

function normalizeMap(rawMap) {
  if (Array.isArray(rawMap)) return rawMap.map(v => String(v).trim()).filter(Boolean);
  if (typeof rawMap === "string") return rawMap.replace(/[\s+]+/g, "").split("");
  return [];
}

function getQuestionBlock(ruleName, qIdx) {
  const rObj = RULES[ruleName];
  if (!rObj || !Array.isArray(rObj.map)) return 0;
  const raw = rObj.map[qIdx];
  const n = parseInt(raw, 10);
  return Number.isNaN(n) || n < 0 ? 0 : n;
}

function getRuleBlockCount(ruleName) {
  const rObj = RULES[ruleName];
  if (!rObj) return 1;
  let maxFromMap = 0;
  if (Array.isArray(rObj.map) && rObj.map.length) {
    for (const raw of rObj.map) {
      const n = parseInt(raw, 10);
      if (!Number.isNaN(n) && n + 1 > maxFromMap) maxFromMap = n + 1;
    }
  }
  const blocksLen = Array.isArray(rObj.blocks) ? rObj.blocks.length : 0;
  const partsLen = Array.isArray(rObj.parts) ? rObj.parts.length : 0;
  return Math.max(1, maxFromMap, blocksLen, partsLen);
}

function getBlockLabel(ruleName, bIdx) {
  const rObj = RULES[ruleName];
  if (!rObj) return "";
  if (Array.isArray(rObj.blocks) && rObj.blocks[bIdx]) return rObj.blocks[bIdx];
  if (Array.isArray(rObj.parts) && rObj.parts[bIdx]) return rObj.parts[bIdx];
  return "";
}

function getBlockIndices(ruleName, bIdx) {
  const rObj = RULES[ruleName];
  if (!rObj || !Array.isArray(rObj.q)) return [];
  const out = [];
  for (let k = 0; k < rObj.q.length; k++) {
    if (getQuestionBlock(ruleName, k) === bIdx) out.push(k);
  }
  return out;
}

function ensureRuleContainer(ruleName, slugHint = "") {
  if (!RULES[ruleName]) {
    RULES[ruleName] = {
      id: slugHint || normalizeRuleKey(ruleName) || "rule",
      type: "full",
      rule: ruleName,
      tip: "",
      full: "",
      blocks: [],
      parts: [],
      qIds: [],
      q: [],
      why: [],
      map: []
    };
  }
  const rObj = RULES[ruleName];
  if (typeof rObj.id !== "string" || !rObj.id.trim()) {
    rObj.id = slugHint || normalizeRuleKey(ruleName) || "rule";
  }
  if (!Array.isArray(rObj.qIds)) rObj.qIds = [];
  if (!Array.isArray(rObj.q)) rObj.q = [];
  if (!Array.isArray(rObj.why)) rObj.why = [];
  if (!Array.isArray(rObj.map)) rObj.map = [];
  if (!Array.isArray(rObj.blocks)) rObj.blocks = [];
  if (!Array.isArray(rObj.parts)) rObj.parts = [];
  return rObj;
}

function resolveBatchBlockString(rawVal, partsList, fallbackStr = "0") {
  if (rawVal === undefined || rawVal === null || rawVal === "") return fallbackStr;
  if (typeof rawVal === "number" || /^\d+$/.test(String(rawVal))) {
    return String(rawVal);
  }
  if (Array.isArray(partsList)) {
    const foundPartIdx = partsList.findIndex(
      p => String(p).toLowerCase() === String(rawVal).toLowerCase()
    );
    return String(foundPartIdx >= 0 ? foundPartIdx : 0);
  }
  return String(rawVal);
}

function normalizeQuestionRecord(item, idx, ruleId, rawWhy, rawMap, rawQIds, partsList, defaultBlockStr = "0") {
  if (item && typeof item === "object" && !Array.isArray(item)) {
    const wArr = Array.isArray(item.w) ? item.w : [];
    const whyVal = typeof item.why === "string"
      ? item.why
      : (Array.isArray(rawWhy) && rawWhy[idx] !== undefined && rawWhy[idx] !== null ? String(rawWhy[idx]) : "");
    const rawBlock = item.block !== undefined && item.block !== null
      ? item.block
      : (Array.isArray(rawMap) ? rawMap[idx] : undefined);
    const blockStr = resolveBatchBlockString(rawBlock, partsList, defaultBlockStr);
    const qId = (typeof item.id === "string" && item.id.trim())
      ? item.id.trim()
      : ((Array.isArray(rawQIds) && typeof rawQIds[idx] === "string" && rawQIds[idx].trim())
          ? rawQIds[idx].trim()
          : `${ruleId}_${idx}`);
    return {
      qId,
      blockStr,
      whyVal,
      tuple: [
        String(item.q ?? ""),
        String(item.a ?? ""),
        String(wArr[0] ?? ""),
        String(wArr[1] ?? ""),
        String(wArr[2] ?? ""),
        whyVal
      ]
    };
  }

  const arr = Array.isArray(item) ? item : [];
  const whyVal = (arr[5] !== undefined && arr[5] !== null && arr[5] !== "")
    ? String(arr[5])
    : (Array.isArray(rawWhy) && rawWhy[idx] !== undefined && rawWhy[idx] !== null ? String(rawWhy[idx]) : "");
  const rawBlock = Array.isArray(rawMap) ? rawMap[idx] : undefined;
  const blockStr = resolveBatchBlockString(rawBlock, partsList, defaultBlockStr);
  const qId = (Array.isArray(rawQIds) && typeof rawQIds[idx] === "string" && rawQIds[idx].trim())
    ? rawQIds[idx].trim()
    : `${ruleId}_${idx}`;

  return {
    qId,
    blockStr,
    whyVal,
    tuple: [
      String(arr[0] ?? ""),
      String(arr[1] ?? ""),
      String(arr[2] ?? ""),
      String(arr[3] ?? ""),
      String(arr[4] ?? ""),
      whyVal
    ]
  };
}

function normalizeFullRuleData(data, slug, ruleName) {
  const { questions: rawQuestions, q: rawQ, why: rawWhy, map: rawMapInput, qIds: rawQIds, ...restData } = data || {};
  const ruleId = (data && typeof data.id === "string" && data.id.trim())
    ? data.id.trim()
    : (slug || normalizeRuleKey(ruleName) || "rule");
  const blocks = Array.isArray(data?.blocks) ? data.blocks.slice() : [];
  const parts = Array.isArray(data?.parts) ? data.parts.slice() : [];
  const normMapInput = normalizeMap(rawMapInput);

  const sourceList = (Array.isArray(rawQuestions) && rawQuestions.length > 0)
    ? rawQuestions
    : (Array.isArray(rawQ) ? rawQ : []);

  const q = [];
  const why = [];
  const map = [];
  const qIds = [];

  sourceList.forEach((item, idx) => {
    const rec = normalizeQuestionRecord(item, idx, ruleId, rawWhy, normMapInput, rawQIds, parts, "0");
    q.push(rec.tuple);
    why.push(rec.whyVal);
    map.push(rec.blockStr);
    qIds.push(rec.qId);
  });

  return {
    ...restData,
    id: ruleId,
    rule: ruleName,
    tip: typeof data?.tip === "string" ? data.tip : "",
    full: typeof data?.full === "string" ? data.full : "",
    blocks,
    parts,
    qIds,
    q,
    why,
    map
  };
}

function appendBatchToRule(ruleObj, batchData) {
  if (!batchData) return;
  const sourceList = (Array.isArray(batchData.questions) && batchData.questions.length > 0)
    ? batchData.questions
    : (Array.isArray(batchData.q) ? batchData.q : []);
  if (!sourceList.length) return;

  if (Array.isArray(batchData.blocks) && batchData.blocks.length > ruleObj.blocks.length) {
    for (let b = ruleObj.blocks.length; b < batchData.blocks.length; b++) {
      if (batchData.blocks[b]) ruleObj.blocks[b] = batchData.blocks[b];
    }
  }
  if (Array.isArray(batchData.parts) && batchData.parts.length > ruleObj.parts.length) {
    for (let p = ruleObj.parts.length; p < batchData.parts.length; p++) {
      if (batchData.parts[p]) ruleObj.parts[p] = batchData.parts[p];
    }
  }

  const ruleId = (typeof ruleObj.id === "string" && ruleObj.id.trim())
    ? ruleObj.id.trim()
    : (normalizeRuleKey(ruleObj.rule) || "rule");
  const normBatchMap = normalizeMap(batchData.map);
  const defaultPart = batchData.part !== undefined ? String(batchData.part) : "0";

  sourceList.forEach((qItem, idx) => {
    const targetIdx = ruleObj.q.length;
    const rec = normalizeQuestionRecord(
      qItem,
      idx,
      ruleId,
      batchData.why,
      normBatchMap,
      batchData.qIds,
      ruleObj.parts,
      defaultPart
    );
    const effectiveId = (qItem && typeof qItem === "object" && !Array.isArray(qItem) && typeof qItem.id === "string" && qItem.id.trim())
      ? qItem.id.trim()
      : ((Array.isArray(batchData.qIds) && typeof batchData.qIds[idx] === "string" && batchData.qIds[idx].trim())
          ? batchData.qIds[idx].trim()
          : `${ruleId}_${targetIdx}`);

    ruleObj.q.push(rec.tuple);
    ruleObj.why.push(rec.whyVal);
    ruleObj.map.push(rec.blockStr);
    ruleObj.qIds.push(effectiveId);
  });
}

const RULES_INDEX_KEY = "toeicRulesIndexV1";
const RULE_CACHE_PREFIX = "toeicRuleCacheV1:";

function saveRuleToCache(slug, ruleObj) {
  if (!slug || !ruleObj) return;
  const key = `${RULE_CACHE_PREFIX}${slug}`;
  const payload = JSON.stringify(ruleObj);
  try {
    localStorage.setItem(key, payload);
  } catch (e) {
    // Evict older per-rule caches if localStorage quota is full, then retry once
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(RULE_CACHE_PREFIX) && k !== key) {
          localStorage.removeItem(k);
          break;
        }
      }
      localStorage.setItem(key, payload);
    } catch (e2) {}
  }
}

function loadRuleFromCache(slug) {
  if (!slug) return null;
  try {
    const raw = localStorage.getItem(`${RULE_CACHE_PREFIX}${slug}`);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

async function ensureRulesLoaded(names) {
  for (const rName of names) {
    const rule = RULES[rName];
    if (!rule) continue;
    if (rule.loaded && Array.isArray(rule.q) && rule.q.length > 0) continue;

    const cached = loadRuleFromCache(rule.id);
    if (cached && Array.isArray(cached.q) && cached.q.length > 0) {
      RULES[rName] = { ...cached, filePath: rule.filePath, loaded: true };
      continue;
    }

    if (rule.filePath) {
      const res = await fetch(`./${rule.filePath}`, { cache: "no-cache" });
      if (!res.ok) throw new Error(`${rule.filePath} (HTTP ${res.status})`);
      const data = await res.json();
      const normalized = normalizeFullRuleData(data, rule.id, rName);
      normalized.filePath = rule.filePath;
      normalized.loaded = true;
      RULES[rName] = normalized;
      saveRuleToCache(rule.id, normalized);
    }
  }
}

async function loadRules() {
  rulesStatus = "loading";
  rulesErrorMsg = "";
  renderCurrentScreen();

  try {
    const manifestRes = await fetch("./data/manifest.json", { cache: "no-cache" });
    if (!manifestRes.ok) throw new Error(`Manifest HTTP ${manifestRes.status}`);
    const manifest = await manifestRes.json();
    const files = Array.isArray(manifest?.files) ? manifest.files : [];
    if (!files.length) throw new Error("Manifest has no files");

    const loadedEntries = await Promise.all(
      files.map(async (filePath) => {
        const cleanPath = String(filePath).replace(/^\.?\//, "");
        const res = await fetch(`./${cleanPath}`, { cache: "no-cache" });
        if (!res.ok) throw new Error(`${cleanPath} (HTTP ${res.status})`);
        const data = await res.json();
        return { filePath: cleanPath, data };
      })
    );

    const nextRules = {};
    const slugToRuleName = new Map();
    const fullEntries = [];
    const batchEntries = [];

    for (const entry of loadedEntries) {
      if (isBatchEntry(entry.filePath, entry.data)) {
        batchEntries.push(entry);
      } else {
        fullEntries.push(entry);
      }
    }

    fullEntries.sort((a, b) => naturalPathCompare(a.filePath, b.filePath));
    batchEntries.sort((a, b) => naturalPathCompare(a.filePath, b.filePath));

    for (const { filePath, data } of fullEntries) {
      const slug = extractRuleSlugFromPath(filePath);
      const ruleName = (data && typeof data.rule === "string" && data.rule.trim())
        ? data.rule.trim()
        : slug;

      const normalized = normalizeFullRuleData(data, slug, ruleName);
      normalized.filePath = filePath;
      normalized.loaded = true;
      nextRules[ruleName] = normalized;

      slugToRuleName.set(normalizeRuleKey(slug), ruleName);
      slugToRuleName.set(normalizeRuleKey(normalized.id), ruleName);
      slugToRuleName.set(normalizeRuleKey(ruleName), ruleName);
    }

    RULES = nextRules;

    for (const { filePath, data } of batchEntries) {
      const slug = extractRuleSlugFromPath(filePath);
      const explicitId = (data && typeof data.id === "string" && data.id.trim())
        ? data.id.trim()
        : "";
      const explicitRule = (data && typeof data.rule === "string" && data.rule.trim())
        ? data.rule.trim()
        : "";
      const explicitSlug = (data && typeof data.ruleSlug === "string" && data.ruleSlug.trim())
        ? data.ruleSlug.trim()
        : "";

      const matchedName =
        slugToRuleName.get(normalizeRuleKey(explicitId)) ||
        slugToRuleName.get(normalizeRuleKey(explicitSlug)) ||
        slugToRuleName.get(normalizeRuleKey(explicitRule)) ||
        slugToRuleName.get(normalizeRuleKey(slug)) ||
        explicitRule ||
        slug;

      const targetRuleObj = ensureRuleContainer(matchedName, explicitId || explicitSlug || slug);
      slugToRuleName.set(normalizeRuleKey(slug), matchedName);
      slugToRuleName.set(normalizeRuleKey(targetRuleObj.id), matchedName);
      slugToRuleName.set(normalizeRuleKey(matchedName), matchedName);
      appendBatchToRule(targetRuleObj, data);
    }

    try {
      localStorage.removeItem("toeicRulesCache");
      localStorage.removeItem(RULES_CACHE_KEY);
      const lightweightIndex = {};
      for (const [rName, rObj] of Object.entries(RULES)) {
        lightweightIndex[rName] = {
          id: rObj.id,
          filePath: rObj.filePath || "",
          tip: rObj.tip || "",
          full: rObj.full || "",
          parts: rObj.parts || [],
          qCount: Array.isArray(rObj.q) ? rObj.q.length : 0
        };
      }
      localStorage.setItem(RULES_INDEX_KEY, JSON.stringify({ files, rules: lightweightIndex }));
    } catch (e) {}

    // Optional Part 6 packs (silently skipped when empty so Part 5 never fails)
    const part6Files = Array.isArray(manifest?.parts?.part6) ? manifest.parts.part6 : [];
    if (part6Files.length > 0) {
      try {
        const p6Loaded = await Promise.all(
          part6Files.map(async (filePath) => {
            const cleanPath = String(filePath).replace(/^\.?\//, "");
            const res = await fetch(`./${cleanPath}`, { cache: "no-cache" });
            if (!res.ok) throw new Error(`${cleanPath} (HTTP ${res.status})`);
            const data = await res.json();
            return normalizePart6Pack(data, extractRuleSlugFromPath(cleanPath));
          })
        );
        PART6_PACKS = p6Loaded;
      } catch (p6Err) {
        console.warn("Part 6 packs could not be loaded:", p6Err);
        PART6_PACKS = [];
      }
    } else {
      PART6_PACKS = [];
    }

    rulesStatus = "ready";
    rulesErrorMsg = "";
  } catch (err) {
    try {
      const cached = localStorage.getItem(RULES_CACHE_KEY);
      if (cached) {
        RULES = JSON.parse(cached);
        rulesStatus = "ready";
        rulesErrorMsg = "";
        renderCurrentScreen();
        return;
      }
    } catch (e) {}
    console.error("Error loading manifest/rules:", err);
    rulesStatus = "error";
    rulesErrorMsg = err.message || "Unknown error";
  }
  renderCurrentScreen();
}

// ---- Language & I18N (UI, feedback, rule explanations; questions/answers/why stay in English) ----

function saveScrollFor(viewKey) {
  if (!viewKey || !scrollPositions.hasOwnProperty(viewKey)) return;
  scrollPositions[viewKey] = window.scrollY || window.pageYOffset || 0;
}

function restoreScrollFor(viewKey) {
  if (!viewKey || !scrollPositions.hasOwnProperty(viewKey)) return;
  const targetY = scrollPositions[viewKey] || 0;
  requestAnimationFrame(() => {
    window.scrollTo({ top: targetY, left: 0, behavior: "instant" });
  });
}

// ---- Engine ----

const SB_PROJECT_URL = "https://fazlcfuqqykrwemogwbb.supabase.co";
const SB_PUBLISHABLE_KEY = "sb_publishable_M_re4NfAALbdETQXnufVew_Q8BAK8Lv";
const sb = supabase.createClient(SB_PROJECT_URL, SB_PUBLISHABLE_KEY);
const DEFAULT_SETTINGS = {mode: 0, countPreset: 20, customCount: 20,recHidden: false};    // true = "Recommended for you" collapsed

let currentUser = null;
let selectedRuleBlocks = {}; // { [ruleName]: number | null }
let lastSession = null; // { names, specificBlock }
let accountMenuOpen = false;
let syncState = "saved"; // "syncing" | "saved" | "error"
let showFirstLoginPseudoModal = false;

function clampCount(val) {
  const n = parseInt(val, 10);
  if (Number.isNaN(n)) return 20;
  return Math.max(1, Math.min(100, n));
}

function getSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem("toeicSettings")) || {};
    const mode = raw.mode == 1 ? 1 : 0;
    const countPreset = [20, 30, 40, "custom"].includes(raw.countPreset) ? raw.countPreset : 20;
    const customCount = clampCount(raw.customCount ?? 20);
    return { mode, countPreset, customCount, recHidden: raw.recHidden === true };
  } catch (e) {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(nextSettings) {
  const clean = {
    mode: nextSettings.mode == 1 ? 1 : 0,
    countPreset: [20, 30, 40, "custom"].includes(nextSettings.countPreset) ? nextSettings.countPreset : 20,
    customCount: clampCount(nextSettings.customCount ?? 20),
    recHidden: nextSettings.recHidden === true
  };
  try {
    localStorage.setItem("toeicSettings", JSON.stringify(clean));
    setPendingSync(true);
    syncPush();
  } catch (e) {}
  return clean;
}

function getEffectiveQuestionCount(settings = getSettings()) {
  if (settings.countPreset === "custom") return clampCount(settings.customCount);
  return clampCount(settings.countPreset);
}

function getUsername() {
  try {
    return (localStorage.getItem("toeicUsername") || "").trim();
  } catch (e) {
    return "";
  }
}

function setUsernameLocal(name) {
  const clean = (name || "").trim();
  try {
    localStorage.setItem("toeicUsername", clean);
  } catch (e) {}
  return clean;
}

function saveUsername(name) {
  const clean = setUsernameLocal(name);
  showFirstLoginPseudoModal = false;
  setPendingSync(true);
  syncPush();
  renderCurrentScreen();
}

function skipFirstLoginPseudo() {
  showFirstLoginPseudoModal = false;
  renderCurrentScreen();
}

function toggleLanguage() {
  const next = getLang() === "fr" ? "en" : "fr";
  setLangLocal(next);
  setPendingSync(true);
  syncPush();
  renderCurrentScreen();
}

function getFavorites() {
  try {
    const arr = JSON.parse(localStorage.getItem("toeicFavorites")) || [];
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

function saveFavorites(favArr) {
  const unique = [...new Set(favArr)];
  try {
    localStorage.setItem("toeicFavorites", JSON.stringify(unique));
    setPendingSync(true);
    syncPush();
  } catch (e) {}
  return unique;
}

function toggleRecommendations() {
  const cur = getSettings();
  saveSettings({ ...cur, recHidden: !cur.recHidden });
  rerenderInPlace();
}
   
function toggleFavorite(ruleName) {
  const favs = getFavorites();
  const idx = favs.indexOf(ruleName);
  if (idx >= 0) favs.splice(idx, 1);
  else favs.push(ruleName);
  lastToggledFav = ruleName;
  saveFavorites(favs);
  rerenderInPlace();
}

function hasPendingSync() {
  try { return localStorage.getItem("toeicPendingSync") === "1"; } catch (e) { return false; }
}

function setPendingSync(pending) {
  try { localStorage.setItem("toeicPendingSync", pending ? "1" : "0"); } catch (e) {}
  if (pending && !navigator.onLine) {
    syncState = "error";
  }
  updateSyncBoxUI();
}

function updateSyncBoxUI() {
  const box = document.getElementById("syncStatusBox");
  if (!box) return;
  box.classList.remove("is-syncing", "is-saved", "is-error");
  let glyph = "✓";
  let title = t("syncSaved");

  if (syncState === "syncing") {
    box.classList.add("is-syncing");
    glyph = "↻";
    title = t("syncing");
  } else if (syncState === "error" || (!navigator.onLine && hasPendingSync())) {
    box.classList.add("is-error");
    glyph = "✕";
    title = t("syncErrorOffline");
  } else {
    box.classList.add("is-saved");
    glyph = "✓";
    title = t("syncSynced");
  }
  box.title = title;
  box.innerHTML = `<span class="sync-glyph">${glyph}</span>`;
}

async function signInWithGoogle() {
  syncState = "syncing";
  updateSyncBoxUI();
  await sb.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: window.location.origin + window.location.pathname }
  });
}

async function signOutGoogle() {
  accountMenuOpen = false;
  showFirstLoginPseudoModal = false;
  await sb.auth.signOut();
  currentUser = null;
  lastSyncedUserId = null;
  localStorage.setItem("toeicStats", JSON.stringify({}));
  localStorage.setItem("toeicHistory", JSON.stringify({}));
  localStorage.setItem("toeicFavorites", JSON.stringify([]));
  localStorage.setItem("toeicUsername", "");
  setLangLocal("en");
  setPendingSync(false);
  syncState = "saved";
  list = null;
  home();
}

function toggleAccountMenu(e) {
  if (e) e.stopPropagation();
  accountMenuOpen = !accountMenuOpen;
  rerenderInPlace();
}

document.addEventListener("click", e => {
  if (!accountMenuOpen) return;
  const pop = document.getElementById("accountPopover");
  const btn = document.getElementById("accountIconBtn");
  if (pop && pop.contains(e.target)) return;
  if (btn && btn.contains(e.target)) return;
  accountMenuOpen = false;
  rerenderInPlace();
});

async function syncPush() {
  if (!currentUser) {
    syncState = "saved";
    updateSyncBoxUI();
    return;
  }
  if (!navigator.onLine) {
    syncState = "error";
    setPendingSync(true);
    return;
  }

  syncState = "syncing";
  updateSyncBoxUI();

  const payloadFull = {
    user_id: currentUser.id,
    stats: getP(),
    history: getHistory(),
    favorites: getFavorites(),
    settings: getSettings(),
    username: getUsername(),
    lang: getLang(),
    updated_at: new Date().toISOString()
  };

  try {
    const { error } = await sb.from("user_progress").upsert(payloadFull);
    if (error) {
      const { error: fallbackErr } = await sb.from("user_progress").upsert({
        user_id: currentUser.id,
        stats: getP(),
        history: getHistory(),
        favorites: getFavorites(),
        settings: getSettings(),
        username: getUsername(),
        updated_at: new Date().toISOString()
      });
      if (fallbackErr) {
        const { error: baseErr } = await sb.from("user_progress").upsert({
          user_id: currentUser.id,
          stats: getP(),
          history: getHistory(),
          updated_at: new Date().toISOString()
        });
        if (baseErr) {
          console.error("Erreur syncPush:", baseErr);
          syncState = "error";
          setPendingSync(true);
          return;
        }
      }
    }
    syncState = "saved";
    setPendingSync(false);
  } catch (e) {
    console.error("Erreur réseau syncPush:", e);
    syncState = "error";
    setPendingSync(true);
  }
}

async function syncPull() {
  if (!currentUser) {
    localStorage.setItem("toeicStats", JSON.stringify({}));
    localStorage.setItem("toeicHistory", JSON.stringify({}));
    localStorage.setItem("toeicFavorites", JSON.stringify([]));
    localStorage.setItem("toeicUsername", "");
    setLangLocal("en");
    syncState = "saved";
    if (!isInActiveScreen()) home();
    return;
  }

  if (hasPendingSync() && navigator.onLine) {
    await syncPush();
  }

  syncState = "syncing";
  updateSyncBoxUI();

  try {
    const { data, error } = await sb
      .from("user_progress")
      .select("*")
      .eq("user_id", currentUser.id)
      .maybeSingle();

    if (error) {
      console.error("Erreur syncPull:", error);
      syncState = "error";
      updateSyncBoxUI();
      return;
    }

    let remoteUsername = "";
    if (data) {
      localStorage.setItem("toeicStats", JSON.stringify(data.stats || {}));
      localStorage.setItem("toeicHistory", JSON.stringify(data.history || {}));
      if (Array.isArray(data.favorites)) {
        localStorage.setItem("toeicFavorites", JSON.stringify(data.favorites));
      }
      if (data.settings && typeof data.settings === "object") {
        const s = data.settings;
        const clean = {
          mode: s.mode == 1 ? 1 : 0,
          countPreset: [20, 30, 40, "custom"].includes(s.countPreset) ? s.countPreset : 20,
          customCount: clampCount(s.customCount ?? 20),
          recHidden: s.recHidden === true
        };
        localStorage.setItem("toeicSettings", JSON.stringify(clean));
      }
      if (typeof data.username === "string") {
        remoteUsername = data.username.trim();
        setUsernameLocal(remoteUsername);
      }
      if (data.lang === "fr" || data.lang === "en") {
        setLangLocal(data.lang);
      } else {
        setLangLocal("en");
      }
    } else {
      localStorage.setItem("toeicStats", JSON.stringify({}));
      localStorage.setItem("toeicHistory", JSON.stringify({}));
      localStorage.setItem("toeicFavorites", JSON.stringify([]));
      setUsernameLocal("");
      setLangLocal("en");
    }

    const promptedKey = "toeicPseudoPrompted_" + currentUser.id;
    const alreadyPrompted = localStorage.getItem(promptedKey) === "1";
    if (!remoteUsername && !alreadyPrompted) {
      localStorage.setItem(promptedKey, "1");
      showFirstLoginPseudoModal = true;
    } else {
      showFirstLoginPseudoModal = false;
    }

    syncState = hasPendingSync() ? "error" : "saved";
    if (!isInActiveScreen()) home();
    else updateSyncBoxUI();
  } catch (e) {
    console.error("Erreur réseau syncPull:", e);
    syncState = "error";
    updateSyncBoxUI();
  }
}

function accountPopoverHtml() {
  if (!currentUser || !accountMenuOpen) return "";
  const curPseudo = getUsername();
  const curLang = getLang();
  const curTheme = getTheme();
  return `<div id="accountPopover" class="account-popover" onclick="event.stopPropagation()">
    <div class="meta"><b>${currentUser.email}</b>${curPseudo ? `<br>${t("usernameLabel")} <b>${curPseudo}</b>` : ""}</div>
    <div class="pseudo-row">
      <input id="accountPseudoInput" type="text" maxlength="32" placeholder="${t("usernamePlaceholder")}" value="${curPseudo.replace(/"/g, "&quot;")}">
      <button class="main" onclick="saveUsername(document.getElementById('accountPseudoInput').value)">OK</button>
    </div>
    <div class="theme-control">
      <span class="theme-control-label">${t("themeLabel")}</span>
      <div class="theme-seg" role="group" aria-label="${t("themeLabel")}">
        <button class="theme-btn ${curTheme === "auto" ? "is-active" : ""}" onclick="setTheme('auto')">${t("themeAuto")}</button>
        <button class="theme-btn ${curTheme === "light" ? "is-active" : ""}" onclick="setTheme('light')">${t("themeLight")}</button>
        <button class="theme-btn ${curTheme === "dark" ? "is-active" : ""}" onclick="setTheme('dark')">${t("themeDark")}</button>
      </div>
    </div>
    <button class="lang-toggle-btn" onclick="toggleLanguage()">
      <span>${t("langButtonLabel", curLang)}</span>
      <span>${t("langBadge", curLang)}</span>
    </button>
    <button class="logout-btn" onclick="signOutGoogle()">${t("signOut")}</button>
  </div>`;
}

function topHeaderHtml() {
  const syncClass = syncState === "syncing"
    ? "sync-box is-syncing"
    : (syncState === "error" || (!navigator.onLine && hasPendingSync()))
      ? "sync-box is-error"
      : "sync-box is-saved";
  const syncGlyph = syncState === "syncing"
    ? '<span class="sync-glyph">↻</span>'
    : (syncState === "error" || (!navigator.onLine && hasPendingSync()))
      ? '<span class="sync-glyph">✕</span>'
      : '<span class="sync-glyph">✓</span>';

  const accountControl = currentUser
    ? `<button id="accountIconBtn" class="account-btn account-icon-btn" title="${t("accountTitle", currentUser.email)}" onclick="toggleAccountMenu(event)" aria-label="${t("accountAria")}">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="8" r="4"></circle>
          <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"></path>
        </svg>
      </button>`
    : `<button class="account-btn" onclick="signInWithGoogle()">${t("signInGoogle")}</button>`;

  return `<header class="top-header">
    <div class="top-left-spacer"></div>
    <button class="nyt-title" title="${t("mainMenuTitle")}" onclick="goHome()">TOEIC Trainer</button>
    <div class="top-right">
      <div id="syncStatusBox" class="${syncClass}" title="${t("syncStatusTitle")}">${syncGlyph}</div>
      ${accountControl}
      ${accountPopoverHtml()}
    </div>
  </header>`;
}

function accountPanelsHtml() {
  if (currentUser && showFirstLoginPseudoModal) {
    const curPseudo = getUsername();
    return `<div class="onboarding-card">
      <h4>${t("welcomePseudoTitle")}</h4>
      <p><small>${t("welcomePseudoDesc")}</small></p>
      <div class="pseudo-row">
        <input id="firstPseudoInput" type="text" maxlength="32" placeholder="${t("yourPseudoPlaceholder")}" value="${curPseudo.replace(/"/g, "&quot;")}">
        <button class="main" onclick="saveUsername(document.getElementById('firstPseudoInput').value)">${t("save")}</button>
        <button onclick="skipFirstLoginPseudo()">${t("skip")}</button>
      </div>
    </div>`;
  }
  return "";
}

function goHome() {
  closeRuleModal();
  const wasOtherView = currentViewName !== "home";
  saveScrollFor(currentViewName);
  scrollPositions.end = 0;
  list = null;
  part6Session = null;
  accountMenuOpen = false;
  animateHomeCards = wasOtherView;
  home(wasOtherView);
}

let list, i, score, played, playedAllCourses;
const $ = document.getElementById("app");
const shuffle = a => a.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);

function isInActiveScreen() {
  return Array.isArray(list) && list.length > 0;
}

function rerenderInPlace() {
  const keepY = window.scrollY || window.pageYOffset || 0;
  if (part6Session) {
    showPart6(part6Session.passageIdx);
  } else if (isInActiveScreen()) {
    show(typeof view === "number" ? view : i);
  } else if (currentViewName === "progress") {
    progress(false);
  } else if (currentViewName === "rules") {
    rules(false);
  } else if (currentViewName === "end") {
    end(true, false);
  } else {
    home(false);
  }
  window.scrollTo({ top: keepY, left: 0, behavior: "instant" });
}

function renderCurrentScreen() {
  rerenderInPlace();
}

function getP() { try { return JSON.parse(localStorage.getItem("toeicStats")) || {}; } catch (e) { return {}; } }

function getQuestionId(ruleName, qIdx) {
  const rObj = RULES[ruleName];
  if (rObj && Array.isArray(rObj.qIds) && typeof rObj.qIds[qIdx] === "string" && rObj.qIds[qIdx].trim()) {
    return rObj.qIds[qIdx].trim();
  }
  const slug = (rObj && typeof rObj.id === "string" && rObj.id.trim())
    ? rObj.id.trim()
    : (normalizeRuleKey(ruleName) || "rule");
  return `${slug}_${qIdx}`;
}

function getRawQuestionStatEntry(ruleStatsObj, ruleName, qIdx) {
  if (!ruleStatsObj || typeof ruleStatsObj !== "object") return undefined;
  const qId = getQuestionId(ruleName, qIdx);
  if (ruleStatsObj[qId] !== undefined) {
    return Array.isArray(ruleStatsObj[qId]) ? ruleStatsObj[qId] : undefined;
  }
  const legacyKey = String(qIdx);
  if (/^\d+$/.test(legacyKey) && qId !== legacyKey && Array.isArray(ruleStatsObj[legacyKey])) {
    return ruleStatsObj[legacyKey];
  }
  return undefined;
}

function syncQuestionStatRow(qId, x) {
  if (!currentUser || !currentUser.id || !qId) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  try {
    sb.from("user_question_stats")
      .upsert(
        {
          user_id: currentUser.id,
          question_id: qId,
          attempts: x[0],
          correct: x[1],
          last_ok: Boolean(x[2]),
          history: x[3],
          updated_at: new Date().toISOString()
        },
        { onConflict: "user_id,question_id" }
      )
      .then(() => {}, () => {});
  } catch (e) {}
}

function record(r, k, ok) {
  const p = getP(), s = (p[r] = p[r] || {});
  const qId = getQuestionId(r, k);
  const legacyKey = String(k);
  const isLegacyNumeric = /^\d+$/.test(legacyKey) && qId !== legacyKey;
  const existing = s[qId] !== undefined
    ? (Array.isArray(s[qId]) ? s[qId] : null)
    : (isLegacyNumeric && Array.isArray(s[legacyKey]) ? s[legacyKey] : null);

  const x = existing
    ? [
        Number(existing[0] || 0),
        Number(existing[1] || 0),
        Number(existing[2] ? 1 : 0),
        Array.isArray(existing[3]) ? existing[3].slice() : []
      ]
    : [0, 0, 0, []];

  x[0]++;
  x[1] += ok ? 1 : 0;
  x[2] = ok ? 1 : 0;
  x[3].push(ok ? 1 : 0);
  if (x[3].length > 20) x[3] = x[3].slice(-20);
  x[4] = Date.now();
  s[qId] = x;
  if (isLegacyNumeric && Object.prototype.hasOwnProperty.call(s, legacyKey)) {
    delete s[legacyKey];
  }
  try {
    localStorage.setItem("toeicStats", JSON.stringify(p));
    setPendingSync(true);
    syncPush();
  } catch (e) {}
  syncQuestionStatRow(qId, x);
}

function getQuestionDifficulty(ruleName, qIdx) {
  const numBlocks = getRuleBlockCount(ruleName);
  if (numBlocks <= 1) return 0.5;
  const bIdx = getQuestionBlock(ruleName, qIdx);
  return Math.max(0, Math.min(1, bIdx / (numBlocks - 1)));
}

function getQuestionStats(ruleName, qIdx) {
  const entry = getRawQuestionStatEntry(getP()[ruleName], ruleName, qIdx);
  const difficulty = getQuestionDifficulty(ruleName, qIdx);
  if (!Array.isArray(entry) || !entry[0]) {
    return { attempts: 0, correct: 0, lastOk: null, acc: 0, hist: [], struggleScore: -1, srsUrgency: 0, difficulty };
  }
  const attempts = Number(entry[0] || 0);
  const correct = Number(entry[1] || 0);
  const lastOk = Number(entry[2] ? 1 : 0);
  const hist = Array.isArray(entry[3]) ? entry[3].map(v => v ? 1 : 0) : [];
  const lastSeenAt = Number(entry[4] || 0);
  const acc = attempts > 0 ? correct / attempts : 0;
  const recentHist = hist.length ? hist.slice(-5) : null;
  const recentAcc = recentHist ? (recentHist.reduce((a, b) => a + b, 0) / recentHist.length) : acc;

  let streak = 0;
  for (let idx = hist.length - 1; idx >= 0; idx--) {
    if (hist[idx] === 1) streak++;
    else break;
  }

  const daysSince = lastSeenAt > 0 ? Math.max(0, (Date.now() - lastSeenAt) / 86400000) : 3;
  const targetIntervalDays = Math.max(0.5, Math.pow(2, streak) * (1.2 - 0.5 * difficulty));
  const dueRatio = Math.min(3.0, daysSince / targetIntervalDays);
  const errorPressure = (1 - recentAcc) * 2.2 + (lastOk === 0 ? 1.8 : 0);
  // Higher srsUrgency = more urgent to review
  const srsUrgency = errorPressure + (dueRatio * 1.5) + (difficulty * 0.4);

  // Lower score = higher priority when reviewing seen questions
  const struggleScore = (lastOk * 2) + recentAcc + (acc * 0.25);
  return { attempts, correct, lastOk, acc, hist, struggleScore, srsUrgency, difficulty };
}

function formatQuestionTrailHtml(ruleName, qIdx) {
  const qs = getQuestionStats(ruleName, qIdx);
  if (!qs.attempts) return "";
  const trail = qs.hist.slice(-10).map(v => v ? `<span style="color:#22c55e">✓</span>` : `<span style="color:#ef4444">✗</span>`).join(" ");
  return `<div style="margin-top:6px;font-size:12px;opacity:.8">${t("qStatsBadge", qs.attempts, qs.correct, trail)}</div>`;
}

function getHistory() { try { return JSON.parse(localStorage.getItem("toeicHistory")) || {}; } catch (e) { return {}; } }
function saveHistory(h) { try { localStorage.setItem("toeicHistory", JSON.stringify(h)); setPendingSync(true); syncPush();} catch (e) {} }

function logHistory(r, items, courseCount = null) {
  if (!items.length) return;
  const now = new Date();
  const date = now.getFullYear() + "-" +
    String(now.getMonth() + 1).padStart(2, "0") + "-" +
    String(now.getDate()).padStart(2, "0") + " " +
    String(now.getHours()).padStart(2, "0") + ":" +
    String(now.getMinutes()).padStart(2, "0");
  const h = getHistory();
  const rec = h[r] = h[r] || { whole: [], parts: {} };
  const c = items.filter(x => x.ok).length;
   const total = items.length;
  const entry = courseCount ? [date, c, total, courseCount] : [date, c, total];
  rec.whole.push(entry);
  const map = RULES[r].map, byPart = {};
  items.forEach(x => { const p = map ? +map[x.k] : 0; (byPart[p] = byPart[p] || []).push(x); });
  for (const p in byPart) {
    rec.parts[p] = rec.parts[p] || [];
    const pc = byPart[p].filter(x => x.ok).length;
    const pt = byPart[p].length;
    rec.parts[p].push(courseCount ? [date, pc, pt, courseCount] : [date, pc, pt]);
  }
  saveHistory(h);
}

function histList(entries) {
  if (!entries || !entries.length) return "";
  const sorted = entries.slice().sort((a, b) => a[0] < b[0] ? 1 : -1);
  return sorted.map(item => {
      const [date, c, total, courseCount] = item;
      const pct = total ? Math.round(100 * c / total) : 0;
      const courseTag = courseCount ? ` · ${t("allCoursesTag", courseCount)}` : "";
    return `<div class="pr"><small>${date} — ${c}/${total} (${pct}%)${courseTag}</small><div class="track"><i style="width:${pct}%;background:#8BCEF7"></i></div></div>`;
  }).join("");
}

function resetProgress() {
  if (confirm(t("resetConfirm"))) {
    try {
      localStorage.removeItem("toeicStats");
      localStorage.removeItem("toeicHistory");
      setPendingSync(true);
      syncPush();
      if (currentUser && currentUser.id && navigator.onLine) {
        sb.from("user_question_stats").delete().eq("user_id", currentUser.id).then(() => {}, () => {});
      }
    } catch (e) {}
    scrollPositions.home = 0;
    home(false);
  }
}

function stat(r, part) {
  const s = getP()[r] || {}, map = RULES[r].map, o = { n: 0, seen: 0, ok: 0, a: 0, c: 0 };
  RULES[r].q.forEach((_, k) => {
    if (part !== undefined && (map ? map[k] : 0) != part) return;
    const x = getRawQuestionStatEntry(s, r, k); o.n++;
    if (x) { o.seen++; o.ok += x[2]; o.a += x[0]; o.c += x[1]; }
  });
  return o;
}

function total() {
  const o = { n: 0, seen: 0, ok: 0, a: 0, c: 0 };
  Object.keys(RULES).forEach(r => { const s = stat(r); for (const f in o) o[f] += s[f]; });
  return o;
}

function bar(label, s) {
  const m = s.n ? Math.round(100 * s.ok / s.n) : 0, acc = s.a ? Math.round(100 * s.c / s.a) : 0;
  return `<div class="pr"><b>${label}</b><div class="track"><i style="width:${m}%"></i></div><small>${t("progressBarSummary", m, s.seen, s.n, acc)}</small></div>`;
}

function progressText(r) {
  const s = stat(r);
  return s.seen ? t("seenSummary", Math.round(100 * s.ok / s.n), s.seen, s.n) : t("notStarted");
}

function buildQuestionStatsHtml(ruleName) {
  const qList = (RULES[ruleName] && RULES[ruleName].q) || [];
  const items = [];
  for (let k = 0; k < qList.length; k++) {
    const qs = getQuestionStats(ruleName, k);
    if (qs.attempts > 0) items.push({ k, q: qList[k][0], qs });
  }
  if (!items.length) return `<details style="margin-top:8px"><summary><small>${t("qStatsTitle")} (0)</small></summary><p><small>${t("qStatsNone")}</small></p></details>`;
  items.sort((a, b) => a.qs.struggleScore - b.qs.struggleScore || b.qs.attempts - a.qs.attempts);
  const rows = items.map(it => {
    const bNum = getQuestionBlock(ruleName, it.k) + 1;
    const trail = it.qs.hist.slice(-10).map(v => v ? `<span style="color:#22c55e">✓</span>` : `<span style="color:#ef4444">✗</span>`).join(" ");
    return `<div style="padding:6px 0;border-bottom:1px solid rgba(128,128,128,.2);font-size:13px">
      <div><b>B${bNum}</b> · ${it.q}</div>
      <div style="opacity:.82;margin-top:2px">${t("qStatsBadge", it.qs.attempts, it.qs.correct, trail)}</div>
    </div>`;
  }).join("");
  return `<details style="margin-top:8px"><summary><small>${t("qStatsTitle")} (${items.length})</small></summary>${rows}</details>`;
}

function progress(restoreScroll = false) {
  if (currentViewName && currentViewName !== "progress") {
    saveScrollFor(currentViewName);
    if (!restoreScroll) scrollPositions.progress = 0;
  }
  currentViewName = "progress";
  list = null;
  const hist = getHistory();
  const body = `<div class="page-title-row"><h2>${t("detailedProgressPageHeading")}</h2><button class="home-pill-btn" onclick="goHome()">${t("homeBtn")}</button></div>` +
    bar(t("overallLabel"), total()) +
    Object.keys(RULES).map(r => {
      const rh = hist[r] || { whole: [], parts: {} };
      let html = `<details><summary><b>${r}</b> · ${progressText(r)}</summary>` +
        bar(t("wholeRuleLabel"), stat(r)) + histList(rh.whole);
      (RULES[r].parts || []).forEach((p, j) => { html += bar(p, stat(r, j)) + histList(rh.parts[j]); });
      html += buildQuestionStatsHtml(r);
      return html + `</details>`;
    }).join("") +
    `<p><small>${t("progressFootnote")}</small></p>
    <button class="danger-reset-btn" onclick="resetProgress()">${t("resetProgressBtn")}</button>`;
  $.innerHTML = topHeaderHtml() + accountPanelsHtml() + viewStageHtml(body, "progress");
  if (restoreScroll) restoreScrollFor("progress");
}

function onModeChange(modeVal) {
  const cur = getSettings();
  saveSettings({ ...cur, mode: Number(modeVal) == 1 ? 1 : 0 });
}

function onPresetChange(presetVal) {
  const cur = getSettings();
  const nextPreset = presetVal === "custom" ? "custom" : clampCount(presetVal);
  const updated = saveSettings({ ...cur, countPreset: nextPreset });
  rerenderInPlace();
  if (nextPreset === "custom") {
    requestAnimationFrame(() => {
      const inp = document.getElementById("customCountInput");
      if (inp) { inp.focus(); inp.select(); }
    });
  }
  return updated;
}

function onCustomCountInput(val) {
  const cur = getSettings();
  const parsed = parseInt(val, 10);
  const clamped = Number.isNaN(parsed) ? cur.customCount : clampCount(parsed);
  try {
    localStorage.setItem("toeicSettings", JSON.stringify({
      ...cur,
      countPreset: "custom",
      customCount: clamped
    }));
    const cta = document.getElementById("generalModeBtn");
    if (cta) cta.textContent = t("generalModeBtn", clamped);
    setPendingSync(true);
    syncPush();
  } catch (e) {}
}

function onCustomCountBlur(val) {
  const cur = getSettings();
  const clamped = clampCount(val);
  saveSettings({ ...cur, countPreset: "custom", customCount: clamped });
  rerenderInPlace();
}

function onRuleBlockSelect(ruleName, val) {
  if (val === "" || val === "all") {
    selectedRuleBlocks[ruleName] = null;
  } else {
    const bIdx = parseInt(val, 10);
    selectedRuleBlocks[ruleName] = Number.isNaN(bIdx) ? null : bIdx;
  }
}

function getOrderedRuleNames() {
  const allNames = Object.keys(RULES);
  const favSet = new Set(getFavorites());
  const favs = allNames.filter(r => favSet.has(r));
  const others = allNames.filter(r => !favSet.has(r));
  return [...favs, ...others];
}

function buildBlockDropdown(ruleName) {
  const numBlocks = getRuleBlockCount(ruleName);
  const currentSel = selectedRuleBlocks[ruleName] ?? null;
  const safeRule = encodeURIComponent(ruleName);

  let opts = `<option value="all" ${currentSel === null ? "selected" : ""}>${t("allBlocks")}</option>`;
  for (let b = 0; b < numBlocks; b++) {
    const bLen = getBlockIndices(ruleName, b).length;
    if (!bLen) continue;
    const labelName = getBlockLabel(ruleName, b);
    opts += `<option value="${b}" ${currentSel === b ? "selected" : ""}>${t("blockPrefix", b + 1, bLen, labelName)}</option>`;
  }

  return `<select class="block-select" title="${t("allBlocks")}" onchange="onRuleBlockSelect(decodeURIComponent('${safeRule}'), this.value)">${opts}</select>`;
}

// Builds 0..3 recommendations for weak/unseen rules or blocks (returns [] if no stats exist yet or all practiced areas are strong)
function getPracticeRecommendations() {
  const rawStats = getP();
  const hasAnyStats = Object.keys(rawStats).some(r => {
    const s = rawStats[r];
    return s && Object.keys(s).some(k => (s[k]?.[0] || 0) > 0);
  });
  if (!hasAnyStats) return [];

  const candidates = [];
  Object.keys(RULES).forEach(r => {
    const qList = RULES[r].q || [];
    if (!qList.length) return;
    const ruleStats = rawStats[r] || {};
    const numBlocks = getRuleBlockCount(r);

    for (let b = 0; b < numBlocks; b++) {
      const indices = getBlockIndices(r, b);
      if (!indices.length) continue;
      let attempts = 0;
      let correct = 0;
      for (const idx of indices) {
        const entry = getRawQuestionStatEntry(ruleStats, r, idx);
        if (entry) {
          attempts += Number(entry[0] || 0);
          correct += Number(entry[1] || 0);
        }
      }
      const bLabel = t("blockShort", b + 1, getBlockLabel(r, b));
      if (attempts === 0) {
        candidates.push({
          priority: 2, // unseen block
          score: 50,
          ruleName: r,
          blockIdx: b,
          title: `${r} · ${bLabel}`,
          reason: t("recNeverDoneBlock", bLabel, r)
        });
      } else {
        const acc = Math.round((100 * correct) / attempts);
        if (acc < 70) {
          candidates.push({
            priority: 1, // weak block (<70% accuracy)
            score: acc,
            ruleName: r,
            blockIdx: b,
            title: `${r} · ${bLabel}`,
            reason: t("recLowBlock", bLabel, r, acc)
          });
        }
      }
    }
  });

  candidates.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.score - b.score;
  });

  // Deduplicate so we don't show 3 blocks of the exact same rule if multiple rules need attention
  const picked = [];
  const seenRules = new Set();
  for (const c of candidates) {
    if (!seenRules.has(c.ruleName)) {
      picked.push(c);
      seenRules.add(c.ruleName);
    }
    if (picked.length >= 3) break;
  }
  return picked;
}

function renderRecommendationsHtml() {
  const recs = getPracticeRecommendations();
  if (!recs.length) return "";
  const hidden = getSettings().recHidden;
  const fr = getLang() === "fr";
  const toggleLabel = hidden ? (fr ? "Afficher" : "Show") : (fr ? "Masquer" : "Hide");
  return `<section class="rec-section">
    <div class="rec-header">
      <h3>${t("recHeading")}</h3>
      <button class="rec-toggle-btn" onclick="toggleRecommendations()">${toggleLabel}</button>
    </div>
    ${hidden ? "" : recs.map(item => {
      const safeRule = encodeURIComponent(item.ruleName);
      return `<div class="rec-card">
        <div class="rec-card-info">
          <span class="rec-card-title">${item.title}</span>
          <span class="rec-card-reason">${item.reason}</span>
        </div>
        <button class="main rec-go-btn" data-rec-rule="${safeRule}" data-rec-block="${item.blockIdx}">${t("recStartBtn")}</button>
      </div>`;
    }).join("")}
  </section>`;
}

function home(restoreScroll = false) {
  if (currentViewName && currentViewName !== "home") saveScrollFor(currentViewName);
  currentViewName = "home";
  list = null;
  part6Session = null;
  const header = topHeaderHtml() + accountPanelsHtml();
  const nav = toeicNavHtml();

  if (activePart === "part6") {
    $.innerHTML = header + viewStageHtml(nav + renderPart6HomeHtml(), "home:part6");
    if (restoreScroll) restoreScrollFor("home");
    return;
  }

  if (rulesStatus === "loading") {
    $.innerHTML = header + viewStageHtml(`${nav}<p class="status-msg">${t("loadingRules")}</p>`, "home:part5:loading");
    return;
  }
  if (rulesStatus === "error") {
    $.innerHTML = header + viewStageHtml(`${nav}<p class="status-msg status-error">${t("loadRulesError", rulesErrorMsg)}</p>`, "home:part5:error");
    return;
  }

  const settings = getSettings();
  const favSet = new Set(getFavorites());
  const orderedRules = getOrderedRuleNames();
  const isCustom = settings.countPreset === "custom";
  const effectiveCount = getEffectiveQuestionCount(settings);
  const recsHtml = renderRecommendationsHtml();
  const allStats = total();

  const toggledFavNow = lastToggledFav;
  lastToggledFav = null;
  const doCardStagger = animateHomeCards && !prefersReducedMotion();
  animateHomeCards = false;

  const customSegHtml = isCustom
    ? `<label class="seg-custom is-editing"><input type="radio" name="qcount" value="custom" checked onchange="onPresetChange(this.value)"><input id="customCountInput" class="seg-custom-input" type="number" min="1" max="100" value="${settings.customCount}" aria-label="${t("customCountAria")}" onclick="event.stopPropagation()" oninput="onCustomCountInput(this.value)" onblur="onCustomCountBlur(this.value)" onkeydown="if(event.key==='Enter'){this.blur();}"></label>`
    : `<label class="seg-custom"><input type="radio" name="qcount" value="custom" onchange="onPresetChange(this.value)">${t("otherCount")}</label>`;

  const part5Body = `${nav}
    <div class="part-header">
      <div>
        <div class="part-eyebrow">${t("sectionReading")} · ${t("part5Short")}</div>
        <h2 class="part-heading">${t("part5Short")} — ${t("part5Name")}</h2>
      </div>
      <span class="part-count-pill">${t("part5Summary", orderedRules.length, allStats.n)}</span>
    </div>
    ${recsHtml}
    <h3>${t("settingsHeading")}</h3>
    <div class="seg">
      <label><input type="radio" name="mode" value="0" ${settings.mode === 0 ? "checked" : ""} onchange="onModeChange(this.value)">${t("modeRegular")}</label>
      <label><input type="radio" name="mode" value="1" ${settings.mode === 1 ? "checked" : ""} onchange="onModeChange(this.value)">${t("modeRandom")}</label>
    </div>
    <div class="seg">
      <label><input type="radio" name="qcount" value="20" ${settings.countPreset === 20 ? "checked" : ""} onchange="onPresetChange(this.value)">20</label>
      <label><input type="radio" name="qcount" value="30" ${settings.countPreset === 30 ? "checked" : ""} onchange="onPresetChange(this.value)">30</label>
      <label><input type="radio" name="qcount" value="40" ${settings.countPreset === 40 ? "checked" : ""} onchange="onPresetChange(this.value)">40</label>
      ${customSegHtml}
    </div>
    <h3>${t("practiceHeading")}</h3>
    <button id="generalModeBtn" class="main cta-btn" onclick="start(Object.keys(RULES))">${t("generalModeBtn", effectiveCount)}</button>
    <p class="section-hint"><small>${t("practiceHint")}</small></p>
    <div class="cards-list">` +
    orderedRules.map((r, idx) => {
      const isFav = favSet.has(r);
      const justPopped = toggledFavNow === r;
      const safeRule = encodeURIComponent(r);
      const staggerCls = doCardStagger ? " card-stagger" : "";
      const staggerStyle = doCardStagger ? ` style="--stagger-i:${Math.min(idx, 10)}"` : "";
      return `<div class="card ${isFav ? "fav-card" : ""}${staggerCls}"${staggerStyle}>
        <div class="card-main">
          <input type="checkbox" class="chk" data-rule="${safeRule}">
          <button class="fav-btn ${isFav ? "is-fav" : ""} ${justPopped ? "fav-pop" : ""}" title="${isFav ? t("removeFav") : t("addFav")}" data-fav-rule="${safeRule}">${isFav ? "★" : "☆"}</button>
          <div class="card-info">
            <b class="card-title">${r}</b>
            <span class="card-qcount">(${t("questionsCountLabel", RULES[r].q.length)})</span>
            <small>${progressText(r)}</small>
          </div>
          <button class="start-rule-btn" data-start-rule="${safeRule}" aria-label="${r}">→</button>
        </div>
        <div class="card-sub">
          ${buildBlockDropdown(r)}
        </div>
      </div>`;
    }).join("") +
    `</div>
    <div class="bar"><button onclick="document.querySelectorAll('.chk').forEach(c=>c.checked=true)">${t("selectAll")}</button>
      <button class="main" onclick="startChecked()">${t("startSelected")}</button></div>
    <h3>${t("progressHeading")}</h3>` + bar(t("allRulesLabel"), allStats) + `
    <div class="bar"><button onclick="progress()">${t("detailedProgressBtn")}</button><button onclick="rules()">${t("rulesBtn")}</button></div>`;

  $.innerHTML = header + viewStageHtml(part5Body, "home:part5");
  bindCardEvents();
  if (restoreScroll) restoreScrollFor("home");
}

function rules(restoreScroll = false) {
  if (currentViewName && currentViewName !== "rules") {
    saveScrollFor(currentViewName);
    if (!restoreScroll) scrollPositions.rules = 0;
  }
  currentViewName = "rules";
  list = null;
  const body = `<div class="page-title-row"><h2>${t("rulesPageHeading")}</h2><button class="home-pill-btn" onclick="goHome()">${t("homeBtn")}</button></div>` +
    getOrderedRuleNames().map(r => {
      const isFav = getFavorites().includes(r);
      const bodyText = t("translateRuleNote", RULES[r].full || RULES[r].tip);
      return `<details><summary><b>${isFav ? "★ " : ""}${r}</b></summary><div class="details-body">${bodyText}</div></details>`;
    }).join("");
  $.innerHTML = topHeaderHtml() + accountPanelsHtml() + viewStageHtml(body, "rules");
  bindCardEvents();
  if (restoreScroll) restoreScrollFor("rules");
}

function bindCardEvents() {
  $.querySelectorAll(".fav-btn[data-fav-rule]").forEach(btn => {
    btn.addEventListener("click", () => toggleFavorite(decodeURIComponent(btn.dataset.favRule)));
  });
  $.querySelectorAll(".start-rule-btn[data-start-rule]").forEach(btn => {
    btn.addEventListener("click", () => {
      const rName = decodeURIComponent(btn.dataset.startRule);
      start([rName], selectedRuleBlocks[rName] ?? null);
    });
  });
  $.querySelectorAll(".rec-go-btn[data-rec-rule]").forEach(btn => {
    btn.addEventListener("click", () => {
      const rName = decodeURIComponent(btn.dataset.recRule);
      const bIdx = Number(btn.dataset.recBlock);
      start([rName], Number.isNaN(bIdx) ? null : bIdx);
    });
  });
}
   
function startChecked() {
  const names = [...document.querySelectorAll(".chk:checked")].map(c => decodeURIComponent(c.dataset.rule));
  if (names.length) start(names); else alert(t("selectOneRuleAlert"));
}

function sampleRegularBalanced(candidates, targetCount) {
  if (!candidates.length || targetCount <= 0) return [];
  const totalAvailable = candidates.length;
  const desired = Math.min(targetCount, totalAvailable);

  const byBlock = new Map();
  candidates.forEach(item => {
    const b = getQuestionBlock(item.r, item.k);
    if (!byBlock.has(b)) byBlock.set(b, []);
    byBlock.get(b).push(item);
  });

  const blockKeys = [...byBlock.keys()].sort((a, b) => a - b);
  const shuffledPools = new Map();
  blockKeys.forEach(b => shuffledPools.set(b, shuffle(byBlock.get(b))));

  const quotas = new Map();
  const numBlocks = blockKeys.length;
  const base = Math.floor(desired / numBlocks);
  const rem = desired % numBlocks;
  let allocated = 0;

  blockKeys.forEach((b, idx) => {
    const qForBlock = Math.min(shuffledPools.get(b).length, base + (idx < rem ? 1 : 0));
    quotas.set(b, qForBlock);
    allocated += qForBlock;
  });

  let deficit = desired - allocated;
  while (deficit > 0) {
    let progressed = false;
    for (const b of blockKeys) {
      if (deficit <= 0) break;
      const pool = shuffledPools.get(b);
      const curQ = quotas.get(b);
      if (curQ < pool.length) {
        quotas.set(b, curQ + 1);
        allocated++;
        deficit--;
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  const selected = [];
  blockKeys.forEach(b => {
    const qForBlock = quotas.get(b);
    selected.push(...shuffledPools.get(b).slice(0, qForBlock));
  });

  return selected;
}

async function start(names, specificBlock = null) {
  try {
    await ensureRulesLoaded(names);
  } catch (err) {
    alert(t("loadRulesError", err.message || "Network error"));
    return;
  }
  lastSession = { names: names.slice(), specificBlock };
  saveScrollFor(currentViewName);
  currentViewName = "session";
  const settings = getSettings();
  const random = settings.mode == 1;
  const targetCount = getEffectiveQuestionCount(settings);
  const allRuleNames = Object.keys(RULES);

  played = names;
  playedAllCourses = (specificBlock === null || specificBlock === undefined) &&
    names.length === allRuleNames.length && allRuleNames.length > 0;

  const candidates = [];
  names.forEach(r => {
    if (!RULES[r]) return;
    RULES[r].q.forEach((q, k) => {
      const bIdx = getQuestionBlock(r, k);
      if (specificBlock !== null && specificBlock !== undefined && bIdx !== specificBlock) return;
      candidates.push({
        r, k, qId: getQuestionId(r, k), q,
        opts: shuffle([q[1], q[2], q[3], q[4]])
      });
    });
  });

  const cappedCount = Math.min(targetCount, candidates.length);
  const unseen = [];
  const seen = [];
  candidates.forEach(c => {
    const qs = getQuestionStats(c.r, c.k);
    if (qs.attempts === 0) unseen.push(c);
    else seen.push({ c, urgency: qs.srsUrgency, tie: Math.random() });
  });

  // Sort seen questions by SRS urgency (highest first)
  seen.sort((a, b) => b.urgency - a.urgency || a.tie - b.tie);

  // Reserve up to 30% of the session for due/struggling seen questions (srsUrgency >= 2.5)
  const dueSeen = seen.filter(x => x.urgency >= 2.5);
  const reviewQuota = Math.min(dueSeen.length, Math.floor(cappedCount * 0.3));
  const fromDueSeen = dueSeen.slice(0, reviewQuota).map(x => x.c);

  const pickFromUnseen = (pool, n) => random ? shuffle(pool).slice(0, n) : sampleRegularBalanced(pool, n);
  const needUnseen = Math.min(unseen.length, cappedCount - fromDueSeen.length);
  const fromUnseen = pickFromUnseen(unseen, needUnseen);

  const remainingNeed = cappedCount - fromDueSeen.length - fromUnseen.length;
  const extraSeen = remainingNeed > 0
    ? seen.slice(reviewQuota, reviewQuota + remainingNeed).map(x => x.c)
    : [];

  list = [...fromDueSeen, ...fromUnseen, ...extraSeen];
  if (random) list = shuffle(list);
  else list.sort((a, b) => getQuestionBlock(a.r, a.k) - getQuestionBlock(b.r, b.k)); // keep easy → hard block order

  i = 0;
  score = 0;
  lastSessionPct = 0;
  lastAnsweredView = null;
  accountMenuOpen = false;
  lastSessionQuestionIdx = null;
  show();
}

function restartLast() {
  if (lastSession) start(lastSession.names, lastSession.specificBlock);
}
   
function show(v) {
  view = v === undefined ? i : v;
  if (!Array.isArray(list) || view >= list.length) return end();
  const it = list[view], [sentence, good, w1, w2, w3, why] = it.q, opts = it.opts;
  const answered = it.ok !== undefined;
  const answeredCount = list.filter(x => x.ok !== undefined).length;
  const blockNum = getQuestionBlock(it.r, it.k) + 1;
  const qNum = view + 1;
  const qTotal = list.length;
  const qPct = qTotal ? Math.round(100 * qNum / qTotal) : 0;
  const prevPct = lastSessionPct;
  const justAnsweredThis = answered && lastAnsweredView === view;
  const questionChanged = lastSessionQuestionIdx !== view;
  lastSessionQuestionIdx = view;
  const animateBar = !prefersReducedMotion() && prevPct !== qPct;
  const safeRule = encodeURIComponent(it.r);
  const qStageCls = questionChanged && !prefersReducedMotion() ? "question-stage q-enter" : "question-stage";

  let html = `
    <div class="session-hud">
      <div class="session-meta-top">
        <span class="session-rule-block">${t("hudRuleBlock", it.r, blockNum)}</span>
        <div class="session-hud-right">
          <span class="session-score">${score}/${answeredCount}</span>
          <button class="finish-pill" onclick="end()">${t("finishBtn")}</button>
        </div>
      </div>
      <div class="session-bar-row">
        <div class="track"><i id="sessionProgressFill" style="width:${animateBar ? prevPct : qPct}%"></i></div>
        <span class="session-bar-count">${qNum}/${qTotal}</span>
      </div>
    </div>
    <div class="${qStageCls}">
      <h3 class="question-stem">${sentence}</h3>
      <div class="opts-grid">` +
    opts.map((o, n) => {
      let cls = "opt";
      if (answered) {
        if (o == good) {
          cls += " ok";
          if (justAnsweredThis && o == it.pick) cls += " just-ok";
        } else if (o == it.pick) {
          cls += " ko";
          if (justAnsweredThis) cls += " just-ko";
        }
      }
      return `<button class="${cls}"${answered ? " disabled" : ""}><span class="opt-key">${n + 1}</span><span class="opt-text">${o}</span></button>`;
    }).join("") +
    `</div>`;

  const prevBtn = view > 0 ? `<button class="nav" onclick="show(${view - 1})">${t("prevBtn")}</button>` : "";
  const nextStepBtn = view < i ? `<button class="nav" onclick="show(${view + 1})">${t("nextStepBtn")}</button>` : "";
  const returnCurBtn = view < i ? `<button class="nav" onclick="show(${i})">${t("returnCurrentBtn")}</button>` : "";
  const ruleModalBtn = `<button class="rule-modal-btn" onclick="openRuleModal(decodeURIComponent('${safeRule}'))">📖 ${t("viewRuleBtn")}</button>`;

  if (!answered) {
    html += `<div class="session-actions-bar"><div class="nav-row">${prevBtn}${nextStepBtn}${returnCurBtn}</div></div>`;
  } else {
    const nextAction = view == i ? `<button class="next main session-next-btn" onclick="advance()">${t("nextBtn")}</button>` : "";
    html += `<div class="session-actions-bar">
        ${nextAction}
        <div class="nav-row">${prevBtn}${nextStepBtn}${returnCurBtn}${ruleModalBtn}</div>
      </div>`;
    const revealCls = justAnsweredThis ? " reveal-up" : "";
    html += `<div class="why${revealCls}">${it.expl}${formatQuestionTrailHtml(it.r, it.k)}</div>`;
  }
  html += `</div>`;
  $.innerHTML = topHeaderHtml() + accountPanelsHtml() + viewStageHtml(html, "session", true);
  lastSessionPct = qPct;
  lastAnsweredView = null;

  if (animateBar) {
    const fill = document.getElementById("sessionProgressFill");
    if (fill) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          fill.style.width = `${qPct}%`;
        });
      });
    }
  }

  if (!answered) {
    const btns = $.querySelectorAll(".opt");
    btns.forEach((b, n) => b.onclick = () => {
      it.ok = opts[n] == good; it.pick = opts[n];
      it.expl = why || (RULES[it.r].why || [])[it.k] || "";
      if (it.ok) score++;
      lastAnsweredView = view;
      record(it.r, it.k, it.ok);
      show(view);
    });
  }
}

function advance() { closeRuleModal(); i++; show(i); }

// Bilingual phrase banks (EN & FR) with optional username personalization
const PHRASE_BANKS = {
  en: {
    highPraise: [
      "Well above your usual average: great momentum on this session!",
      "A real leap forward compared to your average score—nice consistency.",
      "You comfortably beat your usual average; the rules are clearly sinking in.",
      "Strong performance well above your average: sharp focus throughout.",
      "Far ahead of your usual baseline—your reflexes are really taking shape.",
      "Way above your average score: you dodged the classic traps cleanly.",
      "A solid jump over your usual average; your attention clearly paid off.",
      "You set the bar high compared to your usual average—well done!",
      "Decisively above your average: confident execution from start to finish.",
      "A standout session that beats your usual average by a wide margin.",
      "Precision paid off today—well ahead of your usual average.",
      "Strong positive gap over your average: very encouraging trajectory.",
      "Excellent run well above your average; you kept a steady pace.",
      "You pulled well ahead of your usual average—keep this streak going.",
      "Great push above your average; the patterns are clicking into place.",
      "Impressive session well above your usual baseline—sharp work.",
      "You clearly raised your level compared to your usual average.",
      "Well above your average score, validating your recent practice.",
      "Big positive margin over your average; your sentence reading was spot-on.",
      "Above your average with room to spare—a session that builds real confidence."
    ],
    highPraisePseudo: [
      "{pseudo}, that is well above your usual average—great momentum!",
      "Nice jump, {pseudo}! You beat your usual average comfortably on this set.",
      "{pseudo}, strong focus today: well ahead of your usual baseline.",
      "Way to go, {pseudo}—a standout run above your usual average."
    ],
    goodPraise: [
      "Above your usual average—solid work on this set.",
      "A nice step ahead of your average: moving in the right direction.",
      "Slightly above your average score; steady practice is paying off.",
      "Above your average: you handled the key grammar points cleanly.",
      "A small edge over your usual average—well played.",
      "Above your average score; you're keeping a reliable rhythm.",
      "You edged past your usual average—good consistency.",
      "Slightly above your average: good instincts are settling in.",
      "A score above your average that reflects solid concentration.",
      "Above your usual average—nothing accidental about that result.",
      "Good session above your average; you spotted the key cues.",
      "A notch above your average: your habits are working well.",
      "You landed above your usual average—very clean run.",
      "Encouraging positive margin above your average; stay on this track.",
      "Above your average: you avoided unnecessary second-guessing.",
      "Well-paced session, a step ahead of your usual average.",
      "You topped your usual average—clear signs of progress.",
      "Solid score above your average; you stayed locked into the rules.",
      "Above your average: steady tempo and smart choices.",
      "You gained a slight edge over your usual average—keep it up.",
      "Higher than your average score, with strong composure throughout.",
      "Above your average: another solid step forward."
    ],
    goodPraisePseudo: [
      "Solid set, {pseudo}—just above your usual average.",
      "Good rhythm, {pseudo}; you edged ahead of your average score.",
      "{pseudo}, steady habits are paying off with a score above your average."
    ],
    steady: [
      "Right around your usual average: keep going steadily, you're on pace.",
      "In line with your average: nothing to worry about, just keep practicing.",
      "Squarely in your average range—consistency is your best asset.",
      "Right on your usual average: keep this steady rhythm without pressure.",
      "Consistent with your average level; keep building step by step.",
      "Inside your usual average zone: your foundation is stable.",
      "Score matches your usual average—stay on this steady path.",
      "Right in your average: a normal session, and steady reps make the difference.",
      "Very close to your usual average: keep training at this pace.",
      "In your average range: you're holding your level while gaining reps.",
      "Result aligned with your average—no need to force anything, just continue.",
      "Right around your usual average: good continuity, keep the habit alive.",
      "Completely consistent with your average: a natural step in your prep.",
      "In your average zone: keep practicing calmly and the gains will follow.",
      "Matches your usual average—stay with this steady routine.",
      "Right on your average: you're holding the pace cleanly.",
      "Very close to your average score; keep rolling through your sets.",
      "In your usual average range: a solid baseline to build from.",
      "Aligned with your average: nothing dramatic, just steady progress.",
      "Right in your average: consistency always pays off over time."
    ],
    steadyPseudo: [
      "Right on your usual average, {pseudo}—steady reps build real momentum.",
      "{pseudo}, right in your average zone: keep this calm, consistent pace."
    ],
    gentleEncourage: [
      "Slightly below your usual average, nothing to worry about—it happens.",
      "A touch under your average; stay steady and run another set soon.",
      "Small dip compared to your usual average—you'll bounce right back.",
      "Below your average this time, just one session: keep going without stress.",
      "A slight notch under your usual average, nothing that changes your real level.",
      "Under your average: a few subtle traps slipped by, easy to clean up.",
      "Slightly under your usual average; keep your routine and it will click back.",
      "Small dip against your average—use the explanations below to rebound.",
      "Below your usual average on this round; the next session will feel smoother.",
      "A little under your average: no big deal, just keep practicing.",
      "Minor gap below your usual average; stay confident and keep at it.",
      "Slightly below your average—every session helps lock the rules in.",
      "Under your usual average, stay calm: progress is never strictly linear.",
      "A small dip under your average; you've already shown you can score higher.",
      "Below your usual average, nothing alarming—just keep moving forward.",
      "Slightly under your average: review the quick explanations and carry on.",
      "A bit below your usual average; your rhythm will come right back.",
      "Under your average on this set; keep your momentum going."
    ],
    gentleEncouragePseudo: [
      "Just a slight dip, {pseudo}—nothing to stress over, you'll bounce back.",
      "{pseudo}, a touch below your average today; keep your routine rolling."
    ],
    strongEncourage: [
      "Lower than your usual average today, a good chance to spot what tripped you up.",
      "A tougher session compared to your average—take a breather and reset calmly.",
      "Noticeably below your usual average this time; stay confident and reset on a fresh set.",
      "Behind your usual average: every mistake caught here is one less on test day.",
      "Below your usual average on this run—stick with it, the payoff comes next.",
      "A score below your average: take a quick look at the explanations and keep going.",
      "Rougher than your usual average, though these sessions often drive the biggest gains.",
      "Under your average: keep a cool head, steady practice always pays off.",
      "More challenging than your usual average; keep your pace without rushing.",
      "Below your average this round, nothing lost—review the key points calmly.",
      "Tougher than your usual average; hang in there and revisit this set later.",
      "Behind your usual average: a good moment to reinforce the core rules.",
      "Below your average, keep your energy up—one session doesn't define your level.",
      "Lower than your average on this pass; keep working through methodically.",
      "Under your average, stay focused—your instincts will sharpen back up.",
      "Mixed session compared to your average; keep practicing steadily."
    ],
    strongEncouragePseudo: [
      "Tougher set today, {pseudo}—take a breath, check the explanations, and reset calmly.",
      "{pseudo}, don't let a rough round knock your confidence—every catch here helps."
    ],
    focusTarget: [
      "If you want to target one specific area, focus first on {target}.",
      "The widest gap showed up on {target}: a great area to drill next.",
      "Consider putting extra focus on {target} in your next session.",
      "Top priority to review: {target}, where you dipped more than usual.",
      "A quick focused run on {target} will build more comfort here.",
      "{target} stands out as the best area to revisit first.",
      "If you pick just one thing to drill right now, aim for {target}.",
      "The clearest gap is on {target}—a strong candidate for targeted practice.",
      "Best area to work on first to bounce back: {target}.",
      "You'll gain easy points by spending a little extra time on {target}.",
      "Main takeaway area from this session: {target}.",
      "A targeted pass through {target} would strengthen this topic.",
      "The area with the biggest dip is {target}.",
      "To get the most out of your next set, look closely at {target}.",
      "Your clearest room for improvement right now is {target}.",
      "A short detour into {target} will help lock this point down."
    ],
    focusTargetPseudo: [
      "{pseudo}, if you pick one focus next, start with {target}.",
      "Good spot to drill next, {pseudo}: {target} showed the biggest gap."
    ]
  },
  fr: {
    highPraise: [
      "Bien au-dessus de ta moyenne habituelle : belle dynamique sur cette session !",
      "Un vrai bond en avant par rapport à ta moyenne — belle régularité.",
      "Tu dépasses nettement ta moyenne habituelle ; les règles s'ancrent bien.",
      "Excellente performance au-dessus de ta moyenne : concentration au rendez-vous.",
      "Bien devant ta référence habituelle — les réflexes se mettent en place.",
      "Largement au-dessus de ta moyenne : les pièges classiques sont bien évités.",
      "Une belle hausse par rapport à ta moyenne ; ton attention a payé.",
      "Tu places la barre haut par rapport à ta moyenne habituelle — bien joué !",
      "Nettement au-dessus de ta moyenne : exécution solide du début à la fin.",
      "Une session très réussie qui dépasse largement ta moyenne habituelle.",
      "La précision a payé aujourd'hui — bien au-dessus de ta moyenne.",
      "Écart positif solide sur ta moyenne : trajectoire très encourageante.",
      "Très bonne série au-dessus de ta moyenne ; tu as gardé un bon rythme.",
      "Tu passes nettement devant ta moyenne habituelle — garde cette lancée.",
      "Belle poussée au-dessus de ta moyenne ; les automatismes prennent forme.",
      "Session remarquable au-dessus de ta base habituelle — super travail.",
      "Tu élèves clairement ton niveau par rapport à ta moyenne habituelle.",
      "Bien au-dessus de ta moyenne, ce qui valide ta pratique récente.",
      "Belle marge positive sur ta moyenne ; lecture des phrases très propre.",
      "Au-dessus de ta moyenne avec de la marge — une session qui donne confiance."
    ],
    highPraisePseudo: [
      "{pseudo}, c'est bien au-dessus de ta moyenne habituelle — super dynamique !",
      "Beau bond, {pseudo} ! Tu dépasses nettement ta moyenne sur cette série.",
      "{pseudo}, belle concentration aujourd'hui : bien devant ta référence habituelle.",
      "Bien joué, {pseudo} — une session qui dépasse largement ta moyenne."
    ],
    goodPraise: [
      "Au-dessus de ta moyenne habituelle — travail solide sur cette série.",
      "Un bon pas en avant par rapport à ta moyenne : tu vas dans le bon sens.",
      "Légèrement au-dessus de ta moyenne ; la régularité porte ses fruits.",
      "Au-dessus de ta moyenne : les points de grammaire clés sont bien gérés.",
      "Un léger avantage sur ta moyenne habituelle — bien joué.",
      "Au-dessus de ta moyenne ; tu gardes un rythme fiable.",
      "Tu passes juste au-dessus de ta moyenne — bonne régularité.",
      "Légèrement au-dessus de ta moyenne : les bons réflexes s'installent.",
      "Un score au-dessus de ta moyenne qui reflète une bonne concentration.",
      "Au-dessus de ta moyenne habituelle — résultat mérité.",
      "Bonne session au-dessus de ta moyenne ; tu as repéré les bons indices.",
      "Un cran au-dessus de ta moyenne : tes habitudes fonctionnent bien.",
      "Tu finis au-dessus de ta moyenne habituelle — série très propre.",
      "Marge positive encourageante sur ta moyenne ; reste sur cette voie.",
      "Au-dessus de ta moyenne : peu d'hésitations inutiles.",
      "Session bien rythmée, un pas devant ta moyenne habituelle.",
      "Tu dépasses ta moyenne habituelle — signes clairs de progrès.",
      "Score solide au-dessus de ta moyenne ; tu es resté attentif aux règles.",
      "Au-dessus de ta moyenne : tempo régulier et choix pertinents.",
      "Léger gain sur ta moyenne habituelle — continue comme ça.",
      "Au-dessus de ta moyenne avec une bonne maîtrise du début à la fin.",
      "Au-dessus de ta moyenne : encore une étape solide."
    ],
    goodPraisePseudo: [
      "Série solide, {pseudo} — juste au-dessus de ta moyenne habituelle.",
      "Bon rythme, {pseudo} ; tu passes devant ta moyenne sur cette session.",
      "{pseudo}, ta régularité paie avec un score au-dessus de ta moyenne."
    ],
    steady: [
      "Pile dans ta moyenne habituelle : continue régulièrement, tu es dans le rythme.",
      "Conforme à ta moyenne : rien d'inquiétant, poursuis simplement l'entraînement.",
      "En plein dans ta zone habituelle — la régularité reste ton meilleur atout.",
      "Sur ta moyenne habituelle : garde ce rythme régulier sans pression.",
      "Cohérent avec ton niveau moyen ; avance étape par étape.",
      "Dans ta zone habituelle : les bases restent stables.",
      "Score aligné sur ta moyenne — garde ce cap régulier.",
      "Dans ta moyenne : une session normale, ce sont les répétitions qui font la différence.",
      "Très proche de ta moyenne habituelle : garde ce rythme d'entraînement.",
      "Dans ta moyenne : tu tiens ton niveau tout en accumulant des répétitions.",
      "Résultat aligné sur ta moyenne — inutile de forcer, continue tranquillement.",
      "Autour de ta moyenne habituelle : bonne continuité, garde l'habitude.",
      "Totalement cohérent avec ta moyenne : une étape naturelle de préparation.",
      "Dans ta zone moyenne : continue calmement et les progrès suivront.",
      "Conforme à ta moyenne habituelle — reste sur cette routine régulière.",
      "Sur ta moyenne : tu tiens bien le rythme.",
      "Très proche de ta moyenne ; enchaîne tes séries tranquillement.",
      "Dans ta plage habituelle : une base solide pour progresser.",
      "Aligné sur ta moyenne : rien d'alarmant, progression continue.",
      "Dans ta moyenne : la régularité finit toujours par payer."
    ],
    steadyPseudo: [
      "Pile dans ta moyenne, {pseudo} — la régularité construit de vrais automatismes.",
      "{pseudo}, en plein dans ta moyenne : garde ce rythme calme et régulier."
    ],
    gentleEncourage: [
      "Légèrement sous ta moyenne habituelle, rien d'inquiétant — ça arrive.",
      "Un peu sous ta moyenne ; garde le rythme et refais une série bientôt.",
      "Léger recul par rapport à ta moyenne — tu vas vite rebondir.",
      "Sous ta moyenne cette fois, ce n'est qu'une session : continue sans stress.",
      "Un petit cran sous ta moyenne habituelle, rien qui change ton niveau réel.",
      "Sous ta moyenne : quelques pièges subtils sont passés, faciles à corriger.",
      "Légèrement sous ta moyenne ; garde ta routine et ça reviendra.",
      "Petit écart sous ta moyenne — appuie-toi sur les explications pour rebondir.",
      "Sous ta moyenne sur ce tour ; la prochaine session sera plus fluide.",
      "Un peu sous ta moyenne : rien de grave, continue simplement.",
      "Léger écart sous ta moyenne habituelle ; garde confiance et persévère.",
      "Légèrement sous ta moyenne — chaque session aide à ancrer les règles.",
      "Sous ta moyenne habituelle, reste calme : les progrès ne sont jamais linéaires.",
      "Petit creux sous ta moyenne ; tu as déjà montré que tu peux faire mieux.",
      "Sous ta moyenne, rien d'alarmant — continue d'avancer.",
      "Légèrement sous ta moyenne : relis les explications et poursuis.",
      "Un peu sous ta moyenne habituelle ; ton rythme va revenir.",
      "Sous ta moyenne sur cette série ; garde ton élan."
    ],
    gentleEncouragePseudo: [
      "Juste un léger creux, {pseudo} — rien de grave, tu vas rebondir.",
      "{pseudo}, un peu sous ta moyenne aujourd'hui ; garde ta routine."
    ],
    strongEncourage: [
      "Sous ta moyenne habituelle aujourd'hui, l'occasion de repérer ce qui t'a piégé.",
      "Session plus exigeante que ta moyenne — souffle un coup et repars calmement.",
      "Nettement sous ta moyenne cette fois ; garde confiance et relance une série.",
      "En retrait par rapport à ta moyenne : chaque erreur repérée ici est gagnée pour le jour J.",
      "Sous ta moyenne sur cet essai — accroche-toi, la suite sera meilleure.",
      "Score sous ta moyenne : jette un œil aux explications et continue.",
      "Session plus rude que ta moyenne, mais ce sont souvent celles qui font progresser.",
      "Sous ta moyenne : garde la tête froide, la pratique régulière paie toujours.",
      "Plus difficile que ta moyenne habituelle ; garde ton rythme sans te précipiter.",
      "Sous ta moyenne ce tour-ci, rien n'est perdu — reprends les points clés calmement.",
      "Plus accrocheur que ta moyenne ; ne lâche rien et reviens-y plus tard.",
      "En dessous de ta moyenne : bon moment pour consolider les règles de base.",
      "Sous ta moyenne, garde de l'énergie — une session ne résume pas ton niveau.",
      "Plus bas que ta moyenne sur ce passage ; avance méthodiquement.",
      "Sous ta moyenne, reste concentré — tes réflexes vont revenir.",
      "Session irrégulière par rapport à ta moyenne ; continue régulièrement."
    ],
    strongEncouragePseudo: [
      "Série plus rude aujourd'hui, {pseudo} — souffle, regarde les explications et repars calmement.",
      "{pseudo}, ne laisse pas une session difficile te décourager — chaque erreur corrigée compte."
    ],
    focusTarget: [
      "Si tu veux cibler un point précis, concentre-toi d'abord sur {target}.",
      "L'écart le plus marqué apparaît sur {target} : une bonne piste à travailler ensuite.",
      "Pense à accorder plus d'attention à {target} lors de ta prochaine session.",
      "Priorité de révision : {target}, où l'écart a été le plus sensible.",
      "Une courte série ciblée sur {target} t'aidera à être plus à l'aise.",
      "{target} ressort comme le meilleur point à reprendre en premier.",
      "Si tu ne choisis qu'un seul axe à travailler maintenant, vise {target}.",
      "L'écart le plus net concerne {target} — bon candidat pour un entraînement ciblé.",
      "Meilleur point à travailler en priorité pour rebondir : {target}.",
      "Tu gagneras des points facilement en passant un peu plus de temps sur {target}.",
      "Point clé à retenir de cette session : {target}.",
      "Un passage ciblé sur {target} renforcerait ce thème.",
      "La baisse la plus nette se situe sur {target}.",
      "Pour tirer le meilleur de ta prochaine série, regarde de près {target}.",
      "Ta marge de progression la plus claire en ce moment est {target}.",
      "Un petit détour par {target} aidera à bien verrouiller ce point."
    ],
    focusTargetPseudo: [
      "{pseudo}, si tu choisis un axe prioritaire ensuite, commence par {target}.",
      "Bonne piste à cibler ensuite, {pseudo} : {target} affiche l'écart le plus net."
    ]
  }
};

const recentFeedbackSet = new Set();

function pickPhraseFromBucket(standardArr, pseudoArr) {
  const pseudo = getUsername();
  const usePseudo = Boolean(pseudo) && pseudoArr && pseudoArr.length > 0 && Math.random() < 0.45;
  const sourceArr = usePseudo ? pseudoArr : standardArr;
  if (!sourceArr || !sourceArr.length) return "";
  const available = sourceArr.filter(p => !recentFeedbackSet.has(p));
  const pool = available.length ? available : sourceArr;
  let chosen = pool[Math.floor(Math.random() * pool.length)];
  recentFeedbackSet.add(chosen);
  if (recentFeedbackSet.size > 50) {
    const first = recentFeedbackSet.values().next().value;
    recentFeedbackSet.delete(first);
  }
  if (usePseudo) {
    chosen = chosen.replace(/\{pseudo\}/g, `<b>${pseudo}</b>`);
  }
  return chosen;
}

function getRuleBaselinePct(ruleName) {
  const s = getP()[ruleName] || {};
  const qList = (RULES[ruleName] && RULES[ruleName].q) || [];
  let attempts = 0;
  let correct = 0;
  qList.forEach((_, idx) => {
    const entry = getRawQuestionStatEntry(s, ruleName, idx);
    if (entry) {
      attempts += Number(entry[0] || 0);
      correct += Number(entry[1] || 0);
    }
  });
  if (attempts > 0) return (100 * correct) / attempts;
  const st = stat(ruleName);
  return st.n ? (100 * st.ok) / st.n : 50;
}

function getBlockBaselinePct(ruleName, blockIdx) {
  const s = getP()[ruleName] || {};
  const qList = (RULES[ruleName] && RULES[ruleName].q) || [];
  let attempts = 0;
  let correct = 0;
  qList.forEach((_, idx) => {
    if (getQuestionBlock(ruleName, idx) !== blockIdx) return;
    const entry = getRawQuestionStatEntry(s, ruleName, idx);
    if (entry) {
      attempts += Number(entry[0] || 0);
      correct += Number(entry[1] || 0);
    }
  });
  if (attempts > 0) return (100 * correct) / attempts;
  return getRuleBaselinePct(ruleName);
}

function computeSessionReference(doneItems, isSingleCourse) {
   if (!doneItems || !doneItems.length) {
  return { sessionPct: 0, referencePct: 0, refLabel: "", diff: 0, targetLabel: "", targetGap: null };
}
  const sessionCorrect = doneItems.filter(x => x.ok).length;
  const sessionTotal = doneItems.length;
  const sessionPct = sessionTotal ? (100 * sessionCorrect) / sessionTotal : 0;

  let referencePct = 0;
  let refLabel = "";
  if (isSingleCourse) {
    const r = doneItems[0].r;
    referencePct = getRuleBaselinePct(r);
    refLabel = t("refSingleAvg", r);
  } else {
    const byRule = new Map();
    doneItems.forEach(x => byRule.set(x.r, (byRule.get(x.r) || 0) + 1));
    let weightedSum = 0;
    let totalWeight = 0;
    byRule.forEach((count, r) => {
      weightedSum += count * getRuleBaselinePct(r);
      totalWeight += count;
    });
    referencePct = totalWeight ? weightedSum / totalWeight : 50;
    refLabel = t("refWeightedAvg");
  }

  const diff = sessionPct - referencePct;
  let targetLabel = "";
  let targetGap = null;

  if (diff < -5) {
    if (isSingleCourse) {
      const r = doneItems[0].r;
      const blockGroups = new Map();
      doneItems.forEach(x => {
        const b = getQuestionBlock(x.r, x.k);
        if (!blockGroups.has(b)) blockGroups.set(b, []);
        blockGroups.get(b).push(x);
      });
      let worstBlock = null;
      let worstGap = -5;
      blockGroups.forEach((items, b) => {
        const bPct = (100 * items.filter(x => x.ok).length) / items.length;
        const bBase = getBlockBaselinePct(r, b);
        const gap = bPct - bBase;
        if (gap < worstGap) {
          worstGap = gap;
          worstBlock = b;
        }
      });
      if (worstBlock !== null) {
        targetLabel = t("blockShort", worstBlock + 1, getBlockLabel(r, worstBlock));
        targetGap = worstGap;
      }
    } else {
      const ruleGroups = new Map();
      doneItems.forEach(x => {
        if (!ruleGroups.has(x.r)) ruleGroups.set(x.r, []);
        ruleGroups.get(x.r).push(x);
      });
      let worstRule = null;
      let worstGap = -5;
      ruleGroups.forEach((items, r) => {
        const rPct = (100 * items.filter(x => x.ok).length) / items.length;
        const rBase = getRuleBaselinePct(r);
        const gap = rPct - rBase;
        if (gap < worstGap) {
          worstGap = gap;
          worstRule = r;
        }
      });
      if (worstRule !== null) {
        targetLabel = worstRule;
        targetGap = worstGap;
      }
    }
  }

  return {
    sessionPct,
    referencePct,
    refLabel,
    diff,
    targetLabel,
    targetGap
  };
}

function renderReferenceStatsCard(ref) {
  const sPct = Math.round(ref.sessionPct);
  const rPct = Math.round(ref.referencePct);
  const dRound = Math.round(ref.diff);
  const dSign = dRound > 0 ? `+${dRound}%` : `${dRound}%`;
  const dColor = dRound > 5 ? "#22c55e" : (dRound < -5 ? "#ef4444" : "inherit");
  const statusSub = Math.abs(dRound) <= 5 ? t("refOnPar") : (dRound > 0 ? t("refAboveAvg") : t("refBelowAvg"));

  const focusCard = ref.targetLabel
    ? `<div class="ref-stat-item">
        <span class="ref-stat-label">${t("refFocusLabel")}</span>
        <span class="ref-stat-val" style="font-size:14px">${ref.targetLabel}</span>
        <small class="ref-stat-sub">${t("refFocusSub", Math.round(ref.targetGap))}</small>
      </div>`
    : "";

  return `<div class="ref-stats-card">
    <div class="ref-stat-item">
      <span class="ref-stat-label">${t("refSessionLabel")}</span>
      <span class="ref-stat-val">${sPct}%</span>
      <small class="ref-stat-sub">${t("refSessionSub")}</small>
    </div>
    <div class="ref-stat-item">
      <span class="ref-stat-label">${ref.refLabel}</span>
      <span class="ref-stat-val">${rPct}%</span>
      <small class="ref-stat-sub">${t("refBaselineSub")}</small>
    </div>
    <div class="ref-stat-item">
      <span class="ref-stat-label">${t("refVsAvgLabel")}</span>
      <span class="ref-stat-val" style="color:${dColor}">${dSign}</span>
      <small class="ref-stat-sub">${statusSub}</small>
    </div>
    ${focusCard}
  </div>`;
}

function buildSessionFeedback(doneItems, isSingleCourse, precomputedRef = null) {
  if (!doneItems.length) return "";
  const ref = precomputedRef || computeSessionReference(doneItems, isSingleCourse);
  const diff = ref.diff;
  const bank = PHRASE_BANKS[getLang()] || PHRASE_BANKS.en;

  let mainMsg = "";
  if (diff > 18) {
    mainMsg = pickPhraseFromBucket(bank.highPraise, bank.highPraisePseudo);
  } else if (diff > 5) {
    mainMsg = pickPhraseFromBucket(bank.goodPraise, bank.goodPraisePseudo);
  } else if (diff >= -5) {
    mainMsg = pickPhraseFromBucket(bank.steady, bank.steadyPseudo);
  } else if (diff >= -16) {
    mainMsg = pickPhraseFromBucket(bank.gentleEncourage, bank.gentleEncouragePseudo);
  } else {
    mainMsg = pickPhraseFromBucket(bank.strongEncourage, bank.strongEncouragePseudo);
  }

  let targetMsg = "";
  if (diff < -5 && ref.targetLabel) {
    const rawTarget = pickPhraseFromBucket(bank.focusTarget, bank.focusTargetPseudo);
    targetMsg = rawTarget.replace("{target}", `<b>${ref.targetLabel}</b>`);
  }

  return `<div class="feedback-box"><p>${mainMsg}</p>${targetMsg ? `<p>${targetMsg}</p>` : ""}</div>`;
}

let endSessionItems = [];
let selectedEndQuestionIdx = null;
let lastEndContext = null;

function renderEndCorrectionDetail(idx) {
  const panel = document.getElementById("endCorrectionPanel");
  if (!panel) return;
  if (idx === null || idx === undefined || !endSessionItems[idx]) {
    panel.innerHTML = "";
    panel.style.display = "none";
    return;
  }
  const x = endSessionItems[idx];
  const blockNum = getQuestionBlock(x.r, x.k) + 1;
  const statusLabel = x.ok ? t("correctTag") : t("incorrectTag");
  panel.style.display = "block";
  panel.innerHTML = `
    <div class="c-meta">#${idx + 1} · <b>${x.r}</b> · ${t("blockShort", blockNum, "")} · <b>${statusLabel}</b></div>
    <div class="c-sent">${x.q[0]}</div>
    <div class="c-ans">${t("youPrefix")} <b>${x.pick}</b> → ${t("correctPrefix")} <b>${x.q[1]}</b></div>
    ${x.expl ? `<div class="c-why">${x.expl}</div>` : ""}
    ${formatQuestionTrailHtml(x.r, x.k)}
  `;
}

function selectEndQuestion(idx) {
  selectedEndQuestionIdx = (selectedEndQuestionIdx === idx) ? null : idx;
  document.querySelectorAll(".q-box").forEach((btn, bIdx) => {
    btn.classList.toggle("q-selected", bIdx === selectedEndQuestionIdx);
  });
  renderEndCorrectionDetail(selectedEndQuestionIdx);
}

function scrollEndStripBy(deltaPx) {
  const track = document.getElementById("endQuestionStrip");
  if (!track) return;
  track.scrollLeft += deltaPx;
}

function bindEndStripEvents() {
  const track = document.getElementById("endQuestionStrip");
  if (!track) return;
  track.addEventListener("wheel", e => {
    const rawDelta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (rawDelta === 0) return;
    const maxScroll = track.scrollWidth - track.clientWidth;
    if (maxScroll <= 0) return;
    const nextLeft = track.scrollLeft + rawDelta;
    if (nextLeft >= 0 && nextLeft <= maxScroll) {
      track.scrollLeft = nextLeft;
      e.preventDefault();
    } else if (rawDelta < 0 && track.scrollLeft > 0) {
      track.scrollLeft = 0;
      e.preventDefault();
    } else if (rawDelta > 0 && track.scrollLeft < maxScroll) {
      track.scrollLeft = maxScroll;
      e.preventDefault();
    }
  }, { passive: false });
}

function end(reuseContext = false, restoreScroll = false) {
  closeRuleModal();
  if (currentViewName && currentViewName !== "end" && !reuseContext) {
    saveScrollFor(currentViewName);
  }
  currentViewName = "end";

  let done, endScore, endPlayed, isSingleCourse, isAllCourses, refStats, feedbackHtml;

  if (reuseContext && lastEndContext) {
    done = lastEndContext.done;
    endScore = lastEndContext.score;
    endPlayed = lastEndContext.played;
    isSingleCourse = lastEndContext.isSingleCourse;
    isAllCourses = lastEndContext.isAllCourses;
    refStats = lastEndContext.refStats;
    feedbackHtml = lastEndContext.feedbackHtml;
  } else {
    done = Array.isArray(list) ? list.filter(x => x.ok !== undefined) : [];
    endScore = score || 0;
    endPlayed = Array.isArray(played) ? played.slice() : [];
    list = null;
    endSessionItems = done;
    selectedEndQuestionIdx = null;

    const allCount = Object.keys(RULES).length;
    isSingleCourse = endPlayed && endPlayed.length === 1;
    isAllCourses = Boolean(playedAllCourses);

    refStats = computeSessionReference(done, isSingleCourse);
    feedbackHtml = buildSessionFeedback(done, isSingleCourse, refStats);

    endPlayed.forEach(r => {
      const items = done.filter(x => x.r == r);
      if (!items.length) return;
      if (isSingleCourse) {
        logHistory(r, items, null);
      } else if (isAllCourses) {
        logHistory(r, items, allCount);
      }
    });

    lastEndContext = {
      done,
      score: endScore,
      played: endPlayed,
      isSingleCourse,
      isAllCourses,
      refStats,
      feedbackHtml
    };
  }

  const allCount = Object.keys(RULES).length;
  const allTag = isAllCourses ? ` <small>${t("allCoursesTag", allCount)}</small>` : "";
  const pctScore = done.length ? Math.round((100 * endScore) / done.length) : 0;
  const refCardHtml = done.length ? renderReferenceStatsCard(refStats) : "";

  const stripHtml = done.length
    ? `<div class="end-actions-bar">
        <span style="font-size:13px;opacity:.75">${t("questionsStripHeader", done.length)}</span>
      </div>
      <div class="strip-wrapper">
        <button class="strip-arrow" title="${t("scrollLeftAria")}" aria-label="${t("scrollLeftAria")}" onclick="scrollEndStripBy(-220)">‹</button>
        <div id="endQuestionStrip" class="strip-track">
          ${done.map((x, idx) => `<button class="q-box ${x.ok ? "q-ok" : "q-ko"}" onclick="selectEndQuestion(${idx})" title="${t("questionBoxTitle", idx + 1)}">${idx + 1}</button>`).join("")}
        </div>
        <button class="strip-arrow" title="${t("scrollRightAria")}" aria-label="${t("scrollRightAria")}" onclick="scrollEndStripBy(220)">›</button>
      </div>
      <div id="endCorrectionPanel" class="correction-panel" style="display:none"></div>`
    : `<p><small>${t("noQuestionsAnswered")}</small></p>`;

  let rulesAccordionsHtml = "";
  endPlayed.forEach(r => {
    const items = done.filter(x => x.r == r);
    if (!items.length) return;
    const ruleBody = `<p><small>${progressText(r)}</small></p>` +
      Array.from({ length: getRuleBlockCount(r) }, (_, b) => {
        const g = items.filter(x => getQuestionBlock(x.r, x.k) == b);
        const bad = g.filter(x => !x.ok);
        if (!g.length) return "";
        const label = getBlockLabel(r, b);
        return `<p><b>${t("blockScoreTitle", b + 1, label, g.length - bad.length, g.length)}</b></p>` +
          (bad.length ? "<ul>" + bad.map(x => `<li>${x.q[0]}<br>${t("youPrefix")} ${x.pick} → ${t("correctPrefix")} <b>${x.q[1]}</b>${x.expl ? `<details><summary>${t("whySummary")}</summary>` + x.expl + "</details>" : ""}</li>`).join("") + "</ul>" : `<p>${t("noMistakes")}</p>`);
      }).join("") +
      `<div>${t("translateRuleNote", RULES[r].full || RULES[r].tip)}</div>`;

    rulesAccordionsHtml += `<details style="margin:8px 0"><summary><b>${r}</b> · ${progressText(r)}</summary>${ruleBody}</details>`;
  });

  const achievementBadge = done.length && pctScore >= 80
    ? `<span class="end-badge ${pctScore >= 90 ? "end-badge-top" : ""}">${pctScore >= 90 ? t("endBadgeExcellent") : t("endBadgeStrong")}</span>`
    : "";
  const shouldAnimateEnd = !reuseContext && done.length > 0 && !prefersReducedMotion();
  const ringR = 34;
  const ringCirc = 2 * Math.PI * ringR;
  const targetOffset = ringCirc * (1 - pctScore / 100);
  const ringStateCls = pctScore >= 80 ? "ring-high" : (pctScore >= 50 ? "ring-mid" : "ring-low");
  const stCls = (idx) => shouldAnimateEnd ? ` class="stagger-item" style="--stagger-i:${idx}"` : "";

  const scoreRingHtml = done.length
    ? `<div class="score-ring-wrap ${ringStateCls}">
        <svg class="score-ring" viewBox="0 0 80 80" aria-hidden="true">
          <circle class="score-ring-bg" cx="40" cy="40" r="${ringR}"></circle>
          <circle id="scoreRingFill" class="score-ring-fill" cx="40" cy="40" r="${ringR}"
            stroke-dasharray="${ringCirc.toFixed(2)}"
            stroke-dashoffset="${(shouldAnimateEnd ? ringCirc : targetOffset).toFixed(2)}"></circle>
        </svg>
        <span class="score-ring-label"><span id="endPctNum">${shouldAnimateEnd ? 0 : pctScore}</span>%</span>
      </div>`
    : "";

  const endRefHtml = refCardHtml
    ? `<div${stCls(1)}>${refCardHtml}</div>`
    : "";
  const endFeedbackHtml = feedbackHtml
    ? `<div${stCls(2)}>${feedbackHtml}</div>`
    : "";
  const endStripHtml = `<div${stCls(3)}>${stripHtml}</div>`;
  const endRulesHtml = `<div${stCls(4)}><h3>${t("rulesPageHeading")}</h3>${rulesAccordionsHtml}</div>`;

  const endBody = `<div class="end-score-row">
      <div class="end-score-hero">
        ${scoreRingHtml}
        <div>
          <div class="end-score-headline">
            <h2><span id="endScoreNum">${shouldAnimateEnd ? 0 : endScore}</span> / ${done.length}${allTag}</h2>
            ${achievementBadge}
          </div>
          <p class="end-score-sub"><small>${pctScore}% ${t("sessionAccuracyLabel")}</small></p>
        </div>
      </div>
      <div class="end-top-actions">
        <button class="home-pill-btn" onclick="restartLast()">${t("restartBtn")}</button>
        <button class="home-pill-btn" onclick="goHome()">${t("homeBtn")}</button>
      </div>
    </div>
    ${endRefHtml}
    ${endFeedbackHtml}
    ${endStripHtml}
    ${endRulesHtml}`;

  $.innerHTML = topHeaderHtml() + accountPanelsHtml() + viewStageHtml(endBody, "end");

  if (shouldAnimateEnd) {
    const scoreEl = document.getElementById("endScoreNum");
    const pctEl = document.getElementById("endPctNum");
    const ringEl = document.getElementById("scoreRingFill");
    if (ringEl) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          ringEl.style.strokeDashoffset = targetOffset.toFixed(2);
        });
      });
    }
    const duration = 560;
    const t0 = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      if (scoreEl) scoreEl.textContent = String(Math.round(endScore * eased));
      if (pctEl) pctEl.textContent = String(Math.round(pctScore * eased));
      if (p < 1) requestAnimationFrame(tick);
      else {
        if (scoreEl) scoreEl.textContent = String(endScore);
        if (pctEl) pctEl.textContent = String(pctScore);
      }
    };
    requestAnimationFrame(tick);
    if (pctScore >= 80) {
      setTimeout(() => launchCelebrationConfetti(), 120);
    }
  }

  bindEndStripEvents();
  if (restoreScroll) restoreScrollFor("end");
}

document.addEventListener("keydown", e => {
  if (ruleModalOpen) {
    if (e.code === "Escape") {
      closeRuleModal();
      e.preventDefault();
    }
    return;
  }

  const tag = e.target && e.target.tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;

  const opts = $.querySelectorAll(".opt:not([disabled])");
  const nextBtn = $.querySelector(".next");
  const d = /^(Digit|Numpad)([1-4])$/.exec(e.code);

  if (e.code === "Escape" && !$.querySelector(".chk")) return goHome();

  if (Array.isArray(list) && typeof view === "number" && typeof i === "number") {
    if (e.code === "ArrowLeft" && view > 0) {
      show(view - 1);
      e.preventDefault();
      return;
    }
    if (e.code === "ArrowRight") {
      if (view < i) {
        show(view + 1);
        e.preventDefault();
        return;
      } else if (view === i && nextBtn) {
        nextBtn.click();
        e.preventDefault();
        return;
      }
    }
    if (view < i && (e.code === "Space" || e.code === "Enter" || e.code === "NumpadEnter")) {
      show(i);
      e.preventDefault();
      return;
    }
  }

  if (d && opts.length && !nextBtn) {
    opts[d[2] - 1].click();
    e.preventDefault();
  } else if ((e.code === "Space" || e.code === "Enter" || e.code === "NumpadEnter") && nextBtn) {
    nextBtn.click();
    e.preventDefault();
  }
});

let lastSyncedUserId = null;

async function applySessionUser(session, eventName = "") {
  const nextUser = session?.user || null;
  const prevId = currentUser?.id || null;
  const nextId = nextUser?.id || null;
  currentUser = nextUser;

  if (prevId !== nextId) {
    if (!nextUser) {
      if (eventName !== "SIGNED_OUT" && document.visibilityState === "hidden") {
        currentUser = null;
        return;
      }
      lastSyncedUserId = null;
      showFirstLoginPseudoModal = false;
      localStorage.setItem("toeicStats", JSON.stringify({}));
      localStorage.setItem("toeicHistory", JSON.stringify({}));
      localStorage.setItem("toeicFavorites", JSON.stringify([]));
      localStorage.setItem("toeicUsername", "");
      setLangLocal("en");
      if (!isInActiveScreen()) home();
    } else if (lastSyncedUserId !== nextId) {
      lastSyncedUserId = nextId;
      if (!isInActiveScreen()) home();
      await syncPull();
    }
  } else {
    updateSyncBoxUI();
    if (nextUser && hasPendingSync() && navigator.onLine) {
      syncPush();
    }
  }
}

window.addEventListener("online", () => {
  if (currentUser && hasPendingSync()) {
    syncPush();
  } else {
    updateSyncBoxUI();
  }
});

window.addEventListener("offline", () => {
  syncState = "error";
  updateSyncBoxUI();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && navigator.onLine && currentUser && hasPendingSync()) {
    syncPush();
  }
});

applyTheme(getTheme());
setLangLocal(getLang());
loadRules();

sb.auth.getSession().then(({ data: { session } }) => {
  applySessionUser(session, "INITIAL_SESSION");
});

sb.auth.onAuthStateChange((event, session) => {
  applySessionUser(session, event);
});

"use strict";

/* ==========================================================
   Calculator
   The expression is kept as plain text using + - * / and is
   evaluated with a small parser (no eval), so only numbers
   and the four operators can ever run.
   ========================================================== */

const MAX_DIGITS = 15;
const HISTORY_KEY = "calc-history";
const THEME_KEY = "calc-theme";
const OPERATORS = "+-*/";
const PRETTY_OP = { "+": "+", "-": "−", "*": "×", "/": "÷" };

const el = {
  display: document.getElementById("display"),
  expression: document.getElementById("expression"),
  value: document.getElementById("value"),
  preview: document.getElementById("preview"),
  keypad: document.getElementById("keypad"),
  historyPanel: document.getElementById("history"),
  historyToggle: document.getElementById("history-toggle"),
  historyList: document.getElementById("history-list"),
  historyEmpty: document.getElementById("history-empty"),
  historyClear: document.getElementById("history-clear"),
  themeToggle: document.getElementById("theme-toggle"),
  toast: document.getElementById("toast"),
};

const state = {
  expr: "",            // what the user is building, e.g. "12+3.5*-2"
  lastExpr: "",        // the finished calculation shown above the answer
  justEvaluated: false,
  error: "",
  history: loadHistory(),
};

/* ---------- Parsing & evaluating ---------- */

class CalcError extends Error { }

function tokenize(expr) {
  const tokens = [];
  const re = /(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|([+\-*/])/gi;
  let match;
  let consumed = 0;
  while ((match = re.exec(expr)) !== null) {
    if (match.index !== consumed) throw new CalcError("That doesn't look like a calculation");
    consumed = re.lastIndex;
    tokens.push(match[1] !== undefined ? { type: "num", value: parseFloat(match[1]) } : { type: "op", value: match[2] });
  }
  if (consumed !== expr.length) throw new CalcError("That doesn't look like a calculation");
  return tokens;
}

function evaluate(expr) {
  const tokens = tokenize(expr);
  let i = 0;

  const peek = () => tokens[i];
  const next = () => tokens[i++];

  function factor() {
    const t = next();
    if (!t) throw new CalcError("Finish the calculation first");
    if (t.type === "op" && t.value === "-") return -factor();
    if (t.type === "op" && t.value === "+") return factor();
    if (t.type === "num") return t.value;
    throw new CalcError("Finish the calculation first");
  }

  function term() {
    let left = factor();
    while (peek() && (peek().value === "*" || peek().value === "/")) {
      const op = next().value;
      const right = factor();
      if (op === "/" && right === 0) throw new CalcError("Can't divide by zero");
      left = op === "*" ? left * right : left / right;
    }
    return left;
  }

  function expression() {
    let left = term();
    while (peek() && (peek().value === "+" || peek().value === "-")) {
      const op = next().value;
      const right = term();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  const result = expression();
  if (i < tokens.length) throw new CalcError("That doesn't look like a calculation");
  if (!Number.isFinite(result)) throw new CalcError("That number is too big");
  // Trim floating-point noise: 0.1 + 0.2 shows 0.3, not 0.30000000000000004.
  const clean = parseFloat(result.toPrecision(12));
  return Object.is(clean, -0) ? 0 : clean;
}

/* ---------- Formatting ---------- */

function toRaw(n) {
  return String(n);
}

// Adds thousands separators but keeps what the user typed, like "12." or "0.50".
function formatNumberText(text) {
  if (/e/i.test(text)) {
    return Number(text).toLocaleString("en-US", { maximumSignificantDigits: 10, notation: "scientific" }).replace("E", "e");
  }
  const negative = text.startsWith("-");
  const body = negative ? text.slice(1) : text;
  const [intPart, fracPart] = body.split(".");
  const grouped = (intPart || "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (negative ? "−" : "") + grouped + (fracPart !== undefined ? "." + fracPart : "");
}

function formatResult(n) {
  const abs = Math.abs(n);
  if (abs !== 0 && (abs >= 1e15 || abs < 1e-9)) {
    return n.toExponential(6).replace(/\.?0+e/, "e").replace("-", "−");
  }
  return n.toLocaleString("en-US", { maximumFractionDigits: 10 }).replace("-", "−");
}

function prettyExpr(expr) {
  let out = "";
  const re = /(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)|([+\-*/])/gi;
  let match;
  let prevWasOp = true;
  while ((match = re.exec(expr)) !== null) {
    if (match[1] !== undefined) {
      out += formatNumberText(match[1]);
      prevWasOp = false;
    } else if (match[2] === "-" && prevWasOp) {
      out += "−"; // a minus sign on a number, not a subtraction
    } else {
      out += " " + PRETTY_OP[match[2]] + " ";
      prevWasOp = true;
    }
  }
  return out;
}

/* ---------- Editing helpers ---------- */

const isOp = (ch) => OPERATORS.includes(ch);
const lastChar = () => state.expr.slice(-1);

// Finds the number at the end of the expression, including its own minus sign.
function lastNumber() {
  const expr = state.expr;
  let start = expr.length;
  while (start > 0) {
    const ch = expr[start - 1];
    const isExpSign = (ch === "+" || ch === "-") && /e/i.test(expr[start - 2] || "");
    if (/[\d.e]/i.test(ch) || isExpSign) start--;
    else break;
  }
  if (expr[start - 1] === "-" && (start - 1 === 0 || isOp(expr[start - 2]))) start--;
  return { start, text: expr.slice(start) };
}

function resetIfFinished() {
  if (state.error) {
    state.error = "";
    state.expr = "";
    state.lastExpr = "";
  }
  if (state.justEvaluated) {
    state.justEvaluated = false;
    state.expr = "";
  }
}

/* ---------- Actions ---------- */

function inputDigit(d) {
  resetIfFinished();
  const { text } = lastNumber();
  const digits = text.replace(/[-.]/g, "");
  if (digits.length >= MAX_DIGITS) {
    nudge(`Up to ${MAX_DIGITS} digits per number`);
    return;
  }
  if (text === "0" || text === "-0") {
    state.expr = state.expr.slice(0, -1) + d;
  } else {
    state.expr += d;
  }
  render();
}

function inputDecimal() {
  resetIfFinished();
  const { text } = lastNumber();
  if (text.includes(".") || /e/i.test(text)) return;
  state.expr += text === "" || text === "-" ? "0." : ".";
  render();
}

function inputOperator(op) {
  if (state.error) {
    state.error = "";
    state.expr = "";
    state.lastExpr = "";
  }
  state.justEvaluated = false;
  if (state.expr === "" || state.expr === "-") state.expr = "0";
  if (lastChar() === ".") state.expr = state.expr.slice(0, -1);
  // "8 × −" means a negative number is coming, e.g. 8 × −2.
  if (op === "-" && (lastChar() === "*" || lastChar() === "/")) {
    state.expr += "-";
    render();
    return;
  }
  // Typing a new operator replaces the previous one (and a dangling minus sign).
  while (isOp(lastChar())) state.expr = state.expr.slice(0, -1);
  state.expr += op;
  render();
}

function negate() {
  if (state.error) return;
  state.justEvaluated = false;
  const { start, text } = lastNumber();
  if (text === "" || text === "-") {
    // No number yet: start one with a minus sign.
    state.expr = text === "-" ? state.expr.slice(0, -1) : state.expr + "-";
  } else if (text.startsWith("-")) {
    state.expr = state.expr.slice(0, start) + text.slice(1);
  } else {
    state.expr = state.expr.slice(0, start) + "-" + text;
  }
  render();
}

function percent() {
  if (state.error) return;
  const { start, text } = lastNumber();
  if (text === "" || text === "-") return;
  state.justEvaluated = false;
  const value = parseFloat((parseFloat(text) / 100).toPrecision(12));
  state.expr = state.expr.slice(0, start) + toRaw(value);
  render();
}

function backspace() {
  if (state.error) return clearAll();
  if (state.justEvaluated) {
    // After a result, delete only clears the finished calculation line.
    state.justEvaluated = false;
    state.lastExpr = "";
    render();
    return;
  }
  state.expr = state.expr.slice(0, -1);
  render();
}

function clearAll() {
  state.expr = "";
  state.lastExpr = "";
  state.error = "";
  state.justEvaluated = false;
  render();
}

function equals() {
  if (state.error || state.expr === "") return;
  let expr = state.expr;
  while (isOp(expr.slice(-1)) || expr.slice(-1) === ".") expr = expr.slice(0, -1);
  if (expr === "" || !/[+\-*/]/.test(expr.slice(1).replace(/e[+-]/gi, ""))) return; // just a number, nothing to work out
  try {
    const result = evaluate(expr);
    const raw = toRaw(result);
    if (expr !== raw) {
      addToHistory(expr, raw);
    }
    state.lastExpr = prettyExpr(expr) + " =";
    state.expr = raw;
    state.justEvaluated = true;
    render({ pop: true });
  } catch (err) {
    showError(err instanceof CalcError ? err.message : "Something went wrong");
  }
}

function showError(message) {
  state.error = message;
  state.lastExpr = prettyExpr(state.expr);
  render();
  el.display.classList.remove("shake");
  void el.display.offsetWidth; // restart the animation
  el.display.classList.add("shake");
}

/* ---------- Rendering ---------- */

function livePreview() {
  if (state.justEvaluated || state.error) return "";
  let expr = state.expr;
  if (!/[\d.][+\-*/]-?[\d.]/.test(expr)) return ""; // nothing to work out yet
  while (isOp(expr.slice(-1)) || expr.slice(-1) === ".") expr = expr.slice(0, -1);
  try {
    return "= " + formatResult(evaluate(expr));
  } catch {
    return "";
  }
}

function fitText(node, text) {
  const base = window.innerWidth <= 380 ? 48 : 56;
  const fitsAt = 9;
  const size = text.length > fitsAt ? Math.max(22, Math.floor((base * fitsAt) / text.length)) : base;
  node.style.fontSize = size + "px";
}

function render({ pop = false } = {}) {
  let shown;
  if (state.error) {
    shown = state.error;
    el.value.classList.add("is-error");
  } else {
    el.value.classList.remove("is-error");
    if (state.justEvaluated) shown = formatResult(Number(state.expr));
    else shown = state.expr === "" ? "0" : prettyExpr(state.expr);
  }

  el.value.textContent = shown;
  if (!state.error) fitText(el.value, shown);
  el.expression.textContent = state.lastExpr || " ";
  el.preview.textContent = livePreview() || " ";

  if (pop) {
    el.value.classList.remove("pop");
    void el.value.offsetWidth;
    el.value.classList.add("pop");
  }

  // Keep the operator you just chose lit up.
  let pending = null;
  if (!state.justEvaluated && !state.error) {
    const { start, text } = lastNumber();
    const before = state.expr[start - 1];
    // Ends with an operator, or with an operator followed by a minus sign: light that operator.
    if ((text === "" || text === "-") && isOp(before)) pending = before;
  }
  el.keypad.querySelectorAll(".key-op").forEach((key) => {
    key.classList.toggle("is-active", key.dataset.op === pending);
  });
}

/* ---------- Toast ---------- */

let toastTimer;
function toast(message) {
  el.toast.textContent = message;
  el.toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove("is-visible"), 1800);
}

let nudgeShown = 0;
function nudge(message) {
  if (Date.now() - nudgeShown > 2000) {
    toast(message);
    nudgeShown = Date.now();
  }
}

/* ---------- Copy ---------- */

async function copyResult() {
  if (state.error) return;
  let value;
  if (state.justEvaluated || !state.expr) value = state.expr || "0";
  else {
    try { value = toRaw(evaluate(state.expr.replace(/[+\-*/.]+$/, ""))); } catch { value = state.expr; }
  }
  try {
    await navigator.clipboard.writeText(value);
    toast(`Copied ${formatResult(Number(value))}`);
  } catch {
    toast("Couldn't copy. Try selecting the number instead.");
  }
}

/* ---------- History ---------- */

function loadHistory() {
  try {
    const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(saved) ? saved.slice(0, 20) : [];
  } catch {
    return [];
  }
}

function saveHistory() {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history));
  } catch { /* history just won't survive a reload */ }
}

function addToHistory(expr, result) {
  state.history.unshift({ expr, result });
  state.history = state.history.slice(0, 20);
  saveHistory();
  renderHistory();
}

function renderHistory() {
  el.historyList.innerHTML = "";
  state.history.forEach((item) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("aria-label", `Use ${formatResult(Number(item.result))}`);
    const expr = document.createElement("span");
    expr.className = "history-expr";
    expr.textContent = prettyExpr(item.expr) + " =";
    const res = document.createElement("span");
    res.className = "history-result";
    res.textContent = formatResult(Number(item.result));
    btn.append(expr, res);
    btn.addEventListener("click", () => {
      state.expr = item.result;
      state.lastExpr = prettyExpr(item.expr) + " =";
      state.error = "";
      state.justEvaluated = true;
      toggleHistory(false);
      render({ pop: true });
    });
    li.append(btn);
    el.historyList.append(li);
  });
  const empty = state.history.length === 0;
  el.historyEmpty.hidden = !empty;
  el.historyClear.hidden = empty;
}

function toggleHistory(force) {
  const open = typeof force === "boolean" ? force : el.historyPanel.hidden;
  el.historyPanel.hidden = !open;
  el.historyToggle.setAttribute("aria-expanded", String(open));
  el.historyToggle.setAttribute("aria-label", open ? "Hide history" : "Show history");
}

/* ---------- Theme ---------- */

function currentTheme() {
  const set = document.documentElement.dataset.theme;
  if (set) return set;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function updateThemeLabel() {
  const next = currentTheme() === "dark" ? "light" : "dark";
  el.themeToggle.setAttribute("aria-label", `Switch to ${next} mode`);
}

function toggleTheme() {
  const next = currentTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem(THEME_KEY, next); } catch { /* not saved, still switched */ }
  updateThemeLabel();
  toast(next === "dark" ? "Dark mode on" : "Light mode on");
}

/* ---------- Sounds ---------- */

// Every key has its own sound: digits play a rising musical scale,
// operators and functions each get their own pitch and tone type.
const DIGIT_NOTES = [261.63, 293.66, 329.63, 349.23, 392.0, 440.0, 493.88, 523.25, 587.33, 659.25]; // C4 … E5
const OP_SOUNDS = {
  "+": { freq: 698.46, type: "triangle" },
  "-": { freq: 622.25, type: "triangle" },
  "*": { freq: 783.99, type: "square", volume: 0.07 },
  "/": { freq: 554.37, type: "square", volume: 0.07 },
};
const ACTION_SOUNDS = {
  clear: { freq: 130.81, type: "sawtooth", volume: 0.08, duration: 0.25 },
  backspace: { freq: 196.0, type: "sawtooth", volume: 0.07 },
  percent: { freq: 880.0, type: "sine" },
  negate: { freq: 466.16, type: "sine" },
  decimal: { freq: 1046.5, type: "sine", duration: 0.08 },
  equals: { freq: 523.25, type: "sine", chord: [659.25, 783.99], duration: 0.35 },
};

let audioCtx;
function playTone(freq, { type = "sine", duration = 0.15, volume = 0.15 } = {}) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    const now = audioCtx.currentTime;
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  } catch { /* no audio available, the calculator still works */ }
}

function playKeySound(key) {
  let sound;
  if (key.dataset.digit !== undefined) sound = { freq: DIGIT_NOTES[Number(key.dataset.digit)] };
  else if (key.dataset.op) sound = OP_SOUNDS[key.dataset.op];
  else sound = ACTION_SOUNDS[key.dataset.action];
  if (!sound) return;
  playTone(sound.freq, sound);
  (sound.chord || []).forEach((f) => playTone(f, sound));
}

/* ---------- Input wiring ---------- */

function press(key) {
  playKeySound(key);
  if (key.dataset.digit !== undefined) return inputDigit(key.dataset.digit);
  if (key.dataset.op) return inputOperator(key.dataset.op);
  switch (key.dataset.action) {
    case "clear": return clearAll();
    case "backspace": return backspace();
    case "percent": return percent();
    case "negate": return negate();
    case "decimal": return inputDecimal();
    case "equals": return equals();
  }
}

el.keypad.addEventListener("click", (e) => {
  const key = e.target.closest(".key");
  if (key) press(key);
});

function flashKey(selector) {
  const key = el.keypad.querySelector(selector);
  if (!key) return;
  key.classList.add("is-pressed");
  setTimeout(() => key.classList.remove("is-pressed"), 120);
}

const KEY_MAP = {
  "+": '[data-op="+"]',
  "-": '[data-op="-"]',
  "*": '[data-op="*"]',
  "x": '[data-op="*"]',
  "X": '[data-op="*"]',
  "/": '[data-op="/"]',
  ".": '[data-action="decimal"]',
  ",": '[data-action="decimal"]',
  "%": '[data-action="percent"]',
  "Enter": '[data-action="equals"]',
  "=": '[data-action="equals"]',
  "Backspace": '[data-action="backspace"]',
  "Delete": '[data-action="clear"]',
  "Escape": '[data-action="clear"]',
};

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && !window.getSelection().toString()) {
    e.preventDefault();
    copyResult();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  if (e.key === "Escape" && !el.historyPanel.hidden) {
    toggleHistory(false);
    return;
  }
  if (e.key === "h" || e.key === "H") return toggleHistory();
  if (e.key === "t" || e.key === "T") return toggleTheme();

  let selector = null;
  if (/^\d$/.test(e.key)) selector = `[data-digit="${e.key}"]`;
  else if (KEY_MAP[e.key]) selector = KEY_MAP[e.key];
  if (!selector) return;

  // Stop Enter from also "clicking" whichever button has focus.
  e.preventDefault();
  const key = el.keypad.querySelector(selector);
  if (key) {
    flashKey(selector);
    press(key);
  }
});

el.display.addEventListener("click", copyResult);
el.historyToggle.addEventListener("click", () => toggleHistory());
el.historyClear.addEventListener("click", () => {
  state.history = [];
  saveHistory();
  renderHistory();
  toast("History cleared");
});
el.themeToggle.addEventListener("click", toggleTheme);
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", updateThemeLabel);
window.addEventListener("resize", () => render());

updateThemeLabel();
renderHistory();
render();

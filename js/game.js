import { loadDaily } from "./daily.js";
import { findTerm, scoreAnswer, maxScore } from "./scoring.js";

const READ_SECONDS = 3;
const ANSWER_SECONDS = 30;
const app = document.querySelector("#app");
let data, index = 0, results = [], timer;


function el(tag, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

// One gem shape per tier, drawn in code. Colors are set in style.css.
const SHAPES = {
  Dirt: "4,18 7,10 13,8 20,13 19,19",
  Quartz: "12,2 17,7 17,18 12,22 7,18 7,7",
  Fluorite: "12,2 22,12 12,22 2,12",
  Diamond: "7,4 17,4 22,10 12,22 2,10",
  Rockillion: "12,1 15,8 23,9 17,14 19,22 12,18 5,22 7,14 1,9 9,8"
};

function gem(tier) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "gem");
  svg.setAttribute("aria-hidden", "true");
  svg.dataset.tier = tier ?? "none";
  // Facets run from an off-center point to each edge, lit unevenly to look cut.
  const points = (SHAPES[tier] ?? SHAPES.Fluorite).split(" ").map(p => p.split(",").map(Number));
  const add = (list, shade, opacity) => {
    const facet = document.createElementNS(ns, "polygon");
    facet.setAttribute("points", list.map(p => p.join(",")).join(" "));
    facet.setAttribute("class", shade);
    facet.style.fillOpacity = opacity;
    svg.append(facet);
  };
  add(points, "base", 0.8);
  points.forEach((p, i) => {
    const light = [0.75, 0.15, 0.5, 0.05, 0.35][i % 5];
    add([[11, 10], p, points[(i + 1) % points.length]], i % 2 ? "dark" : "light", light);
  });
  add(points.map(([x, y]) => [11 + (x - 11) * 0.45, 10 + (y - 10) * 0.45]), "light", 0.45);
  return svg;
}

const total = () => results.reduce((sum, r) => sum + r.points, 0);

// Find sounds, made from tapped materials instead of musical notes:
// each tier is a small struck object, and rarer ones ring longer and higher.
// Each partial is [frequency ratio, loudness, how long it rings in seconds].
const STRIKES = {
  Quartz:  { pitch: 2100, partials: [[1, 1, .32], [1.43, .5, .2], [2.17, .3, .1]], click: .5 },
  Fluorite: { pitch: 1250, partials: [[1, 1, .6], [2.76, .45, .35], [5.4, .2, .15]], click: .35 },
  Diamond: { pitch: 2300, partials: [[1, 1, 1.7], [2.32, .5, 1.1], [4.25, .3, .6], [6.63, .15, .3]], click: .4 },
  Rockillion: { pitch: 1900, partials: [[1, 1, 2.4], [2.32, .5, 1.5], [4.25, .3, .8]], click: .4, again: [0.13, 1.47] }
};

function noise(ctx, seconds) {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  return source;
}

function burst(ctx, out, at, type, freq, seconds, level) {
  const source = noise(ctx, seconds);
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(level, at);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
  source.connect(filter).connect(gain).connect(out);
  source.start(at);
}

function strike(ctx, out, at, spec, shift = 1) {
  burst(ctx, out, at, "highpass", 4000, 0.012, spec.click);
  const base = spec.pitch * shift * (1 + (Math.random() - 0.5) * 0.02);
  for (const [ratio, level, ring] of spec.partials) {
    const osc = ctx.createOscillator();
    osc.frequency.value = base * ratio;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level * 0.3, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + ring);
    osc.connect(gain).connect(out);
    osc.start(at);
    osc.stop(at + ring);
  }
}

export function playFind(ctx, tier, at = ctx.currentTime) {
  const out = ctx.createGain();
  out.gain.value = 0.5;
  out.connect(ctx.destination);
  if (tier === "Dirt") {
    // A soft thump and a few crumbs falling.
    burst(ctx, out, at, "lowpass", 380, 0.22, 1.2);
    const thump = ctx.createOscillator();
    const gain = ctx.createGain();
    thump.frequency.setValueAtTime(110, at);
    thump.frequency.exponentialRampToValueAtTime(55, at + 0.12);
    gain.gain.setValueAtTime(0.7, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.14);
    thump.connect(gain).connect(out);
    thump.start(at);
    thump.stop(at + 0.15);
    for (let i = 0; i < 4; i++) burst(ctx, out, at + 0.1 + Math.random() * 0.25, "bandpass", 900 + Math.random() * 900, 0.03, 0.25);
    return;
  }
  const spec = STRIKES[tier];
  if (!spec) return;
  strike(ctx, out, at, spec);
  if (spec.again) strike(ctx, out, at + spec.again[0], spec, spec.again[1]);
}

let audio;
function sfx(tier) {
  try {
    audio ??= new AudioContext();
    audio.resume();
    playFind(audio, tier);
  } catch (err) {
    console.warn(`Sound did not play: ${err.message}`);
  }
}

function countdown(seconds, onTick, onEnd) {
  clearInterval(timer);
  const end = Date.now() + seconds * 1000;
  const tick = () => {
    const left = Math.ceil((end - Date.now()) / 1000);
    if (left > 0) return onTick(left);
    clearInterval(timer);
    onEnd();
  };
  timer = setInterval(tick, 200);
  tick();
}

function showQuestion() {
  const q = data.questions[index];
  const form = el("form");
  const input = el("input");
  input.autocomplete = "off";
  input.spellcheck = false;
  input.disabled = true;
  input.setAttribute("aria-label", "Your answer");
  const button = el("button", "Answer");
  button.disabled = true;
  form.append(input, button);
  const clock = el("p", "", "clock");
  const skip = el("button", "Skip", "skip");
  skip.type = "button";
  const message = el("p");
  const bar = el("div", "", "bar");
  const fill = el("i");
  bar.append(fill);
  const trail = el("div", "", "trail");
  data.questions.forEach((_, i) => trail.append(gem(results[i]?.tier)));
  message.setAttribute("role", "status");
  app.replaceChildren(
    trail, el("p", `Question ${index + 1} of ${data.questions.length}`),
    el("h2", q.question, "glass"), clock, bar, form, skip, message
  );

  let done = false;
  const finish = (name, score, skipped = false) => {
    done = true;
    clearInterval(timer);
    results.push({ q, name, tier: score?.tier, points: score?.points ?? 0 });
    bar.hidden = true;
    skip.hidden = true;
    input.disabled = button.disabled = true;
    clock.textContent = "";
    message.textContent = score
      ? `${name}: ${score.tier}, +${score.points}`
      : skipped ? "Skipped." : "Time’s up.";
    if (score) {
      message.className = "reveal";
      sfx(score.tier);
      message.prepend(gem(score.tier));
      trail.children[index].replaceWith(gem(score.tier));
    }
    const last = index === data.questions.length - 1;
    const next = el("button", last ? "See results" : "Next question");
    next.onclick = () => { index++; last ? showResults() : showQuestion(); };
    app.append(next);
    next.focus();
  };

  skip.onclick = () => { if (!done) finish(null, null, true); };

  form.onsubmit = event => {
    event.preventDefault();
    if (done) return;
    const name = findTerm(input.value, data.terms);
    if (!name) { message.textContent = "Not recognized. Check the spelling or be more specific."; return; }
    const score = scoreAnswer(q, name, data.categories);
    if (!score) { message.textContent = `${name} doesn’t count here. Try again.`; return; }
    finish(name, score);
  };

  countdown(READ_SECONDS,
    s => clock.textContent = `Read the question: ${s}`,
    () => {
      input.disabled = button.disabled = false;
      input.focus();
      countdown(ANSWER_SECONDS,
        s => {
          clock.textContent = `${s} seconds left`;
          fill.style.width = `${(s / ANSWER_SECONDS) * 100}%`;
        },
        () => finish(null, null));
    });
}

// There is no player data yet, so the bell curve uses an assumed typical day:
// an average score near 22% of the maximum, with most players within 10% of it.
const TYPICAL_MEAN = 0.22;
const TYPICAL_SPREAD = 0.1;

function erf(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
}

function bellCurve(score, max) {
  const ns = "http://www.w3.org/2000/svg";
  const mean = max * TYPICAL_MEAN;
  const spread = max * TYPICAL_SPREAD;
  const W = 300, H = 100, left = 10, width = 280, base = 80, tall = 58;
  const x = value => left + (value / max) * width;
  const y = value => base - tall * Math.exp(-0.5 * ((value - mean) / spread) ** 2);
  const line = (to, from = 0) => {
    let d = `M${x(from)},${base}`;
    for (let i = 0; i <= 60; i++) {
      const v = from + ((to - from) * i) / 60;
      d += ` L${x(v).toFixed(1)},${y(v).toFixed(1)}`;
    }
    return `${d} L${x(to)},${base} Z`;
  };
  const make = (tag, attrs) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  const percent = Math.round(50 * (1 + erf((score - mean) / (spread * Math.SQRT2))));
  const svg = make("svg", { viewBox: `0 0 ${W} ${H}`, class: "bell", role: "img",
    "aria-label": `Your score of ${score} compared with the average of about ${Math.round(mean)}` });
  const label = (text, at, top, anchor = "middle") => {
    const node = make("text", { x: at, y: top, "text-anchor": anchor });
    node.textContent = text;
    return node;
  };
  const markerX = Math.min(Math.max(x(score), 30), W - 30);
  svg.append(
    make("path", { d: line(max), class: "bell-all" }),
    make("path", { d: line(score), class: "bell-you" }),
    make("line", { x1: x(mean), x2: x(mean), y1: 20, y2: base, class: "bell-mean" }),
    make("line", { x1: x(score), x2: x(score), y1: 8, y2: base, class: "bell-marker" }),
    make("line", { x1: left, x2: W - left, y1: base, y2: base, class: "bell-axis" }),
    label("You", markerX, 10),
    label("Average", x(mean), 22, x(mean) > W - 70 ? "end" : "start"),
    label("0", left, 95, "start"),
    label(String(max), W - left, 95, "end")
  );
  const box = el("div", "", "glass stat");
  box.append(
    svg,
    el("p", `Better than about ${Math.min(99, Math.max(1, percent))}% of players.`),
    el("small", "The curve is an estimate of a typical day, not real player data.")
  );
  return box;
}

// One collapsed row per question: the player's answer (if any) and every accepted answer.
function questionDropdown(q, r) {
  const list = el("ul");
  for (const c of data.categories) {
    const answers = q.answers[c.name] ?? [];
    if (!answers.length) continue;
    const item = el("li", answers.join(", "));
    const icon = gem(c.name);
    icon.removeAttribute("aria-hidden");
    icon.setAttribute("role", "img");
    icon.setAttribute("aria-label", c.name);
    item.prepend(icon);
    list.append(item);
  }
  const drop = el("details", "", "glass");
  drop.append(el("summary", q.question));
  if (r) drop.append(el("p", r.name ? `Your answer: ${r.name}, +${r.points}` : "No answer"));
  drop.append(list);
  return drop;
}

// The share card: a picture and a text version of the day, with no answers in either.
const TIER_COLORS = { Dirt: "#9a6b45", Quartz: "#ff9ccb", Fluorite: "#2fd07a", Diamond: "#35d5f2", Rockillion: "#ffb400" };
const TIER_EMOJI = { Dirt: "🟤", Quartz: "🩷", Fluorite: "🟢", Diamond: "💎", Rockillion: "⭐" };

function drawGem(ctx, tier, x, y, size) {
  const k = size / 24;
  const at = ([px, py]) => [x + px * k, y + py * k];
  const trace = points => {
    ctx.beginPath();
    points.map(at).forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.closePath();
  };
  ctx.lineJoin = "round";
  if (!tier) {
    trace(SHAPES.Fluorite.split(" ").map(p => p.split(",").map(Number)));
    ctx.setLineDash([8, 6]);
    ctx.strokeStyle = "#7c8a92";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.setLineDash([]);
    return;
  }
  const points = SHAPES[tier].split(" ").map(p => p.split(",").map(Number));
  ctx.save();
  ctx.shadowColor = "#000a";
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 6;
  trace(points);
  ctx.fillStyle = TIER_COLORS[tier];
  ctx.fill();
  ctx.restore();
  points.forEach((point, i) => {
    trace([[11, 10], point, points[(i + 1) % points.length]]);
    ctx.fillStyle = i % 2 ? "#112233" : "#ffffff";
    ctx.globalAlpha = [0.75, 0.15, 0.5, 0.05, 0.35][i % 5];
    ctx.fill();
  });
  trace(points.map(([px, py]) => [11 + (px - 11) * 0.45, 10 + (py - 10) * 0.45]));
  ctx.fillStyle = "#ffffff";
  ctx.globalAlpha = 0.45;
  ctx.fill();
  ctx.globalAlpha = 1;
  trace(points);
  ctx.strokeStyle = "#ffffffcc";
  ctx.lineWidth = 3;
  ctx.stroke();
}

function shortDate(key) {
  return toDate(key).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}

function drawCard(score, max) {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 640;
  const ctx = canvas.getContext("2d");
  const font = "'Segoe UI', system-ui, sans-serif";
  const back = ctx.createLinearGradient(0, 0, 0, 640);
  back.addColorStop(0, "#5d676e");
  back.addColorStop(1, "#14181b");
  ctx.fillStyle = back;
  ctx.fillRect(0, 0, 1080, 640);
  ctx.fillStyle = "#262c30";
  ctx.fillRect(40, 40, 1000, 560);
  const sheen = ctx.createLinearGradient(0, 40, 0, 300);
  sheen.addColorStop(0, "#ffffff2a");
  sheen.addColorStop(1, "#ffffff00");
  ctx.fillStyle = sheen;
  ctx.fillRect(40, 40, 1000, 260);
  ctx.strokeStyle = "#7c8a92";
  ctx.lineWidth = 3;
  ctx.strokeRect(40, 40, 1000, 560);

  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#e8f9ff";
  ctx.font = `700 60px ${font}`;
  ctx.textAlign = "left";
  ctx.fillText("Rockillion", 90, 135);
  ctx.fillStyle = "#b9c6cc";
  ctx.font = `400 32px ${font}`;
  ctx.textAlign = "right";
  ctx.fillText(shortDate(data.date), 990, 135);
  ctx.fillStyle = "#7c8a92";
  ctx.fillRect(90, 165, 900, 2);

  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 130px ${font}`;
  ctx.fillText(`${score} / ${max}`, 540, 320);

  const size = 110, gap = 28;
  const startX = (1080 - (results.length * size + (results.length - 1) * gap)) / 2;
  results.forEach((r, i) => drawGem(ctx, r.tier, startX + i * (size + gap), 380, size));

  ctx.fillStyle = "#b9c6cc";
  ctx.font = `400 28px ${font}`;
  ctx.fillText("A daily Science Olympiad rocks and minerals game", 540, 545);
  ctx.fillStyle = "#8e9ba2";
  ctx.font = `400 20px ${font}`;
  ctx.fillText("Not affiliated with Science Olympiad, Inc.", 540, 580);
  return canvas;
}

function shareText(score, max) {
  const row = results.map(r => (r.tier ? TIER_EMOJI[r.tier] : "⬛")).join("");
  return `Rockillion ${shortDate(data.date)}\n${score} / ${max}\n${row}\n${location.origin}${location.pathname}`;
}

function shareBox(score, max) {
  const box = el("div", "", "glass stat share");
  const canvas = drawCard(score, max);
  const picture = el("img", "", "share-img");
  picture.src = canvas.toDataURL("image/png");
  picture.alt = `Rockillion result card: ${score} out of ${max}`;
  const status = el("p", "");
  status.setAttribute("role", "status");
  const text = shareText(score, max);
  const row = el("div", "", "share-row");

  const flash = message => { status.textContent = message; };
  const toBlob = () => new Promise(resolve => canvas.toBlob(resolve, "image/png"));

  if (navigator.share) {
    const share = el("button", "Share");
    share.type = "button";
    share.onclick = async () => {
      try {
        const file = new File([await toBlob()], "rockillion.png", { type: "image/png" });
        if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], text });
        else await navigator.share({ text });
      } catch (err) {
        if (err.name !== "AbortError") flash("Sharing isn’t available here. Try Copy text.");
      }
    };
    row.append(share);
  }
  const copy = el("button", "Copy text", "back");
  copy.type = "button";
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      flash("Copied. Paste it anywhere.");
    } catch {
      flash("Couldn’t copy automatically. Press and hold the picture to save it instead.");
    }
  };
  const save = el("button", "Save image", "back");
  save.type = "button";
  save.onclick = () => {
    const link = document.createElement("a");
    link.href = picture.src;
    link.download = `rockillion-${data.date}.png`;
    link.click();
    flash("If nothing downloaded, press and hold the picture to save it.");
  };
  row.append(copy, save);
  box.append(el("h3", "Share your result"), picture, row, status);
  return box;
}

function showResults(fromSaved = false) {
  const score = total();
  const max = results.reduce((sum, r) => sum + maxScore(r.q, data.categories), 0);
  if (!fromSaved) {
    saved.days[data.date] = {
      score, max,
      answers: results.map(r => ({ id: r.q.id, name: r.name, tier: r.tier, points: r.points }))
    };
    persist();
  }
  const heading = el("h2", `You scored ${score} / ${max}`, "glass");
  app.replaceChildren(heading);
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const began = performance.now();
    const count = now => {
      const t = Math.min(1, (now - began) / 1200);
      heading.textContent = `You scored ${Math.round(score * t)} / ${max}`;
      if (t < 1) requestAnimationFrame(count);
    };
    requestAnimationFrame(count);
  }
  app.append(bellCurve(score, max));
  try {
    app.append(shareBox(score, max));
  } catch (err) {
    app.append(el("p", `The share card couldn’t be built: ${err.message}`, "glass"));
  }
  for (const r of results) app.append(questionDropdown(r.q, r));
  const legend = el("details", "", "glass legend");
  const key = keyList();
  legend.append(
    el("summary", "How scoring works"),
    el("p", "Each accepted answer belongs to a rarity tier. The less common the answer, the more points it earns."),
    key
  );
  app.append(legend);
  const back = el("button", "Back to menu", "back");
  back.onclick = showMenu;
  app.append(back);
}

// Saved progress lives in this browser only.
const STORE = "rockillion";
let saved = { days: {} };
try {
  const raw = JSON.parse(localStorage.getItem(STORE));
  if (raw && typeof raw.days === "object") saved = raw;
} catch {}
function persist() {
  try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch {}
}

const toDate = key => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d); };
const keyOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayBefore = key => { const d = toDate(key); d.setDate(d.getDate() - 1); return keyOf(d); };

function streaks() {
  let best = 0, run = 0, previous = null;
  for (const key of Object.keys(saved.days).sort()) {
    run = previous && dayBefore(key) === previous ? run + 1 : 1;
    best = Math.max(best, run);
    previous = key;
  }
  let current = 0;
  let key = saved.days[data.date] ? data.date : dayBefore(data.date);
  while (saved.days[key]) { current++; key = dayBefore(key); }
  return { current, best };
}

function keyList() {
  const list = el("ul");
  for (const c of data.categories) {
    const item = el("li", `${c.name}: ${c.points} points`);
    item.prepend(gem(c.name));
    list.append(item);
  }
  return list;
}

function menuItem(title, hint, action, primary = false) {
  const item = el("button", "", primary ? "menu-item primary" : "menu-item");
  item.type = "button";
  item.append(el("strong", title));
  if (hint) item.append(el("span", hint));
  item.onclick = action;
  return item;
}

function infoScreen(title, ...content) {
  const back = el("button", "Back to menu", "back");
  back.onclick = showMenu;
  app.replaceChildren(el("h2", title), ...content, back);
}

function startRound() {
  index = 0;
  results = [];
  showQuestion();
}

function viewSaved() {
  const day = saved.days[data.date];
  results = day.answers
    .map(a => ({ ...a, q: data.questions.find(q => q.id === a.id) }))
    .filter(r => r.q);
  showResults(true);
}

function showStats() {
  const days = Object.values(saved.days);
  const { current, best } = streaks();
  const bestDay = days.reduce((top, d) => (!top || d.score > top.score ? d : top), null);
  const average = days.length ? Math.round(days.reduce((sum, d) => sum + d.score, 0) / days.length) : 0;
  const rows = [
    ["Days played", days.length],
    ["Current streak", current],
    ["Best streak", best],
    ["Best score", bestDay ? `${bestDay.score} / ${bestDay.max}` : "None yet"],
    ["Average score", days.length ? average : "None yet"]
  ];
  const grid = el("dl", "", "stats");
  for (const [label, value] of rows) grid.append(el("dt", label), el("dd", String(value)));
  const clear = el("button", "Clear saved stats", "back");
  let sure = false;
  clear.onclick = () => {
    if (!sure) { sure = true; clear.textContent = "Click again to confirm"; return; }
    saved = { days: {} };
    persist();
    showStats();
  };
  infoScreen("Streak and stats", grid, el("small", "Saved in this browser only."), clear);
}

function showHowTo() {
  const steps = el("ol");
  for (const line of [
    `Each day has ${data.questions.length} questions about rocks and minerals.`,
    `You get a short moment to read, then ${ANSWER_SECONDS} seconds to type an answer.`,
    "Your first accepted answer locks in and scores. A wrong guess costs nothing, so keep trying until time runs out or you skip.",
    "Rarer answers earn more points. Small typos are forgiven.",
    "Come back tomorrow for a new set and keep your streak going."
  ]) steps.append(el("li", line));
  infoScreen(
    "How to play", steps,
    el("h3", "How points work"),
    el("p", "The less common the answer, the more points it earns."),
    keyList()
  );
}

const prettyDate = key => toDate(key).toLocaleDateString(undefined,
  { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const pastDays = () => Object.keys(data.daily).filter(k => k < data.date).sort().reverse();

// A month calendar: days with questions are blue buttons, everything else is greyed out.
function showArchive(month) {
  const days = pastDays();
  if (!days.length) return infoScreen("Archive", el("p", "No past days yet."));
  const first = days[days.length - 1].slice(0, 7);
  const last = days[0].slice(0, 7);
  if (typeof month !== "string" || month < first || month > last) month = last;
  const [year, number] = month.split("-").map(Number);
  const shift = n => keyOf(new Date(year, number - 1 + n, 1)).slice(0, 7);

  const head = el("div", "", "cal-head");
  const prev = el("button", "‹", "back");
  const next = el("button", "›", "back");
  prev.type = next.type = "button";
  prev.setAttribute("aria-label", "Previous month");
  next.setAttribute("aria-label", "Next month");
  prev.disabled = month <= first;
  next.disabled = month >= last;
  prev.onclick = () => showArchive(shift(-1));
  next.onclick = () => showArchive(shift(1));
  head.append(prev, el("strong", new Date(year, number - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" })), next);

  const grid = el("div", "", "cal");
  for (const name of ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]) {
    grid.append(el("span", name.slice(0, 1), "cal-day-name"));
  }
  for (let i = 0; i < new Date(year, number - 1, 1).getDay(); i++) grid.append(el("span"));
  for (let d = 1; d <= new Date(year, number, 0).getDate(); d++) {
    const key = `${month}-${String(d).padStart(2, "0")}`;
    const open = days.includes(key);
    const cell = el("button", String(d), open ? "day open" : "day");
    cell.type = "button";
    cell.disabled = !open;
    if (open) {
      const played = saved.days[key];
      cell.setAttribute("aria-label", `${prettyDate(key)}, ${played ? "played" : "not played"}`);
      if (played) cell.classList.add("played");
      cell.onclick = () => showArchiveDay(key);
    }
    grid.append(cell);
  }
  const key = el("div", "", "cal-key");
  for (const [label, style] of [["Not played", "swatch"], ["Played", "swatch played"]]) {
    const entry = el("span");
    entry.append(el("i", "", style), label);
    key.append(entry);
  }
  infoScreen("Archive", head, grid, key);
}

function showArchiveDay(key) {
  const day = saved.days[key];
  const questions = data.daily[key].map(id => data.allQuestions.find(q => q.id === id)).filter(Boolean);
  const drops = questions.map(q => {
    const a = day?.answers.find(x => x.id === q.id);
    return questionDropdown(q, a ?? null);
  });
  const back = el("button", "Back to archive", "back");
  back.onclick = () => showArchive(key.slice(0, 7));
  infoScreen(prettyDate(key), el("p", day ? `You scored ${day.score} / ${day.max}` : "You didn’t play this day."), ...drops, back);
}

function showMenu() {
  const played = saved.days[data.date];
  const { current } = streaks();
  const tiers = el("div", "", "tiers");
  Object.keys(SHAPES).forEach(tier => tiers.append(gem(tier)));
  const playItem = !data.questions.length
    ? menuItem("No challenge today", `Nothing is scheduled for ${data.date}`, () => {}, true)
    : played
      ? menuItem("View today’s results", `You scored ${played.score} / ${played.max}`, viewSaved, true)
      : menuItem("Play today’s challenge", `${data.questions.length} questions · ${data.date}`, startRound, true);
  if (!data.questions.length) playItem.disabled = true;
  app.replaceChildren(
    tiers,
    playItem,
    menuItem("Archive", "", () => showArchive()),
    menuItem("How to play", "Rules and score system", showHowTo),
    menuItem("Streak and stats", current ? `${current}-day streak` : "No streak yet", showStats)
  );
}

loadDaily().then(loaded => {
  data = loaded;
  showMenu();
}).catch(err => {
  app.replaceChildren(el("p", `Could not load: ${err.message}`));
});

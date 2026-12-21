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
  const W = 300, H = 130, left = 10, width = 280, base = 105, tall = 85;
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
    label("0", left, 122, "start"),
    label(String(max), W - left, 122, "end")
  );
  const box = el("div", "", "glass");
  box.append(
    svg,
    el("p", `Better than about ${Math.min(99, Math.max(1, percent))}% of players.`),
    el("small", "The curve is an estimate of a typical day, not real player data.")
  );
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
  for (const r of results) {
    const list = el("ul");
    for (const c of data.categories) {
      const answers = r.q.answers[c.name] ?? [];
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
    drop.append(
      el("summary", r.q.question),
      el("p", r.name ? `Your answer: ${r.name}, +${r.points}` : "No answer"),
      list
    );
    app.append(drop);
  }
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
  item.append(el("strong", title), el("span", hint));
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
  infoScreen("How to play", steps);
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
    menuItem("How to play", "The rules in under a minute", showHowTo),
    menuItem("Scoring key", "What each rarity tier is worth", () =>
      infoScreen("Scoring key", el("p", "The less common the answer, the more points it earns."), keyList())),
    menuItem("Streak and stats", current ? `${current}-day streak` : "No streak yet", showStats)
  );
}

loadDaily().then(loaded => {
  data = loaded;
  showMenu();
}).catch(err => {
  app.replaceChildren(el("p", `Could not load: ${err.message}`));
});

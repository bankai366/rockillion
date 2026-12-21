// Loads the data, checks it for mistakes, and shows today's questions.
async function load(name) {
  const res = await fetch(`data/${name}.json`);
  if (!res.ok) throw new Error(`${name}.json: ${res.status}`);
  return res.json();
}

function todayKey() {
  const d = new Date();
  const pad = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function check(questions, categories, terms) {
  const tiers = new Set(categories.map(c => c.name));
  const names = new Set(terms.map(t => t.name));
  const ids = new Set();
  const problems = [];
  for (const q of questions) {
    if (ids.has(q.id)) problems.push(`Duplicate id: ${q.id}`);
    ids.add(q.id);
    const seen = new Set();
    for (const [tier, answers] of Object.entries(q.answers)) {
      if (!tiers.has(tier)) problems.push(`${q.id}: unknown tier "${tier}"`);
      for (const a of answers) {
        if (!names.has(a)) problems.push(`${q.id}: "${a}" is not in terms.json`);
        if (seen.has(a)) problems.push(`${q.id}: "${a}" is listed twice`);
        seen.add(a);
      }
    }
  }
  return problems;
}

async function start() {
  const [q, c, t, daily] = await Promise.all(
    ["questions", "categories", "terms", "daily"].map(load)
  );
  const problems = check(q.questions, c.categories, t.terms);
  const date = todayKey();
  const ids = daily[date] ?? [];
  if (ids.length !== 7) problems.push(`${date} has ${ids.length} of 7 questions`);
  const lines = ids.map(id =>
    q.questions.find(x => x.id === id)?.question ?? `Missing question: ${id}`
  );
  document.querySelector("#status").textContent =
    [`Date: ${date}`, ...lines, "", "Checks:", ...(problems.length ? problems : ["All good"])].join("\n");
}

start().catch(err => {
  document.querySelector("#status").textContent = `Could not load: ${err.message}`;
});

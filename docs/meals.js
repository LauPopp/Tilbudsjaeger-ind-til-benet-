/* Madplan og budget – regelbaseret, ingen AI. Alt gemmes kun på telefonen.
   * Ugeplan: for hver dag vælger du, om du spiser frokost/aftensmad hjemme, og om der kommer gæster.
   * Meal prep: aftensmad laves til flere dage ad gangen (fx 2 dage pr. gang) i store portioner.
   * Frokost: rugbrød med pålæg (leverpostej, tunsalat, æggesalat …).
   * Ét samlet indkøb (fx om søndagen): ingredienser lægges sammen på tværs af retter, så du ikke køber dobbelt.
   * Pris: billigste tilbud nær dig/på ruten den dag, du handler; ellers Rema 1000's normalpris.
   * Budget: pr. måned (fx 3.000 kr, mål 2.000 kr) – planen og dine kvitteringer måles mod det. */
"use strict";

const M = { recipes: null, swapped: new Set() };
const DAYS = ["Mandag", "Tirsdag", "Onsdag", "Torsdag", "Fredag", "Lørdag", "Søndag"];
const mealPrefs = () => JSON.parse(localStorage.getItem("tj_meal_prefs") || '{"like":{},"dislike":{},"done":{}}');
const saveMealPrefs = (p) => localStorage.setItem("tj_meal_prefs", JSON.stringify(p));
const planSettings = () => Object.assign({
  budget: 3000, goal: 2000, persons: 1, lunch: true, dinner: true, prep: 2, leftovers: false, shop: "sunday", big: true, avoid: "",
}, JSON.parse(localStorage.getItem("tj_plan_settings") || "{}"));
const savePlanSettings = (s) => localStorage.setItem("tj_plan_settings", JSON.stringify(s));

// ---------- datoer ----------
const isoDay = (d) => d.toISOString().slice(0, 10);
/** Den uge, der planlægges: fra næste mandag (eller denne uge, hvis du vælger at handle i dag). */
function planWeek(s) {
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const dow = (today.getDay() + 6) % 7;            // mandag = 0
  const monday = new Date(today);
  // "i dag": denne uges mandag. "søndag": næste mandag (er det søndag i dag, er det i morgen).
  monday.setDate(today.getDate() + (s.shop === "today" ? -dow : 7 - dow));
  const days = DAYS.map((n, i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return d; });
  const shopDate = s.shop === "today" ? today : (() => { const d = new Date(monday); d.setDate(monday.getDate() - 1); return d < today ? today : d; })();
  return { monday, days, shopDate };
}
const weekState = (key) => JSON.parse(localStorage.getItem("tj_week_" + key) || "null")
  || DAYS.map(() => ({ lunch: true, dinner: true, guests: 0 }));
const saveWeekState = (key, st) => localStorage.setItem("tj_week_" + key, JSON.stringify(st));

// ---------- søgeord (samme regler som scraper/meals.py) ----------
const L = "a-zæøåéü";
const specCache = new Map();
function compileSpec(spec) {
  if (specCache.has(spec)) return specCache.get(spec);
  const inc = [], exc = [];
  for (let w of spec.split("|")) {
    w = w.trim().toLowerCase(); if (!w) continue;
    const target = w.startsWith("-") ? exc : inc;
    w = w.replace(/^-/, "");
    const escd = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    target.push(w.startsWith("=") ? `(?<![${L}])${escd(w.slice(1))}(?![${L}])` : `(?<![${L}])${escd(w.replace(/\*$/, ""))}`);
  }
  const c = { inc: inc.length ? new RegExp(inc.join("|")) : null, exc: exc.length ? new RegExp(exc.join("|")) : null };
  specCache.set(spec, c);
  return c;
}
function matchSpec(text, spec) {
  const c = compileSpec(spec), t = (text || "").toLowerCase();
  return !!(c.inc && c.inc.test(t)) && !(c.exc && c.exc.test(t));
}

// ---------- pris pr. ingrediens ----------
function packsNeeded(qty, unit, o) {
  const conv = { g: ["kg", 1000], ml: ["l", 1000], stk: ["stk", 1] }[unit];
  if (!o.a || !conv || o.u !== conv[0]) return 1;
  return Math.max(1, Math.ceil(qty / (o.a * conv[1]) - 0.05));
}

let SHOP_TS = Date.now();
function priceIngredient(ing, qty) {
  let best = null;
  if (hasPlace()) {
    for (const o of D.offers) {
      // Tilbuddet skal gælde den dag, du handler.
      if (ts(o.t) < SHOP_TS || ts(o.f) > SHOP_TS + 864e5) continue;
      if (!matchSpec(o.h, ing.s) || !catalogNearby(o.k)) continue;
      if (prefs.chains && !prefs.chains.includes(o.c)) continue;
      const packs = packsNeeded(qty, ing.u, o);
      const cost = packs * o.p;
      if (!best || cost < best.cost) best = { kind: "offer", o, packs, cost, chain: o.c, name: o.h };
    }
  }
  const r = ing.r;
  let rema = null;
  if (r) {
    const packs = r.amt ? Math.max(1, Math.ceil(qty / r.amt - 0.05)) : 1;
    rema = { kind: "rema", packs, cost: packs * r.p, chain: "rema", name: r.n, under: r.s, camp: r.camp };
  }
  if (!best || (rema && rema.cost < best.cost)) best = rema || best;
  if (best && rema && best.kind === "offer") best.saved = Math.max(0, rema.cost - best.cost);
  return best;
}

/** Pris for en ret til et bestemt antal portioner (opskrifterne er til 4). */
function priceRecipe(rec, portions) {
  const factor = portions / 4;
  let total = 0, saved = 0, onOffer = 0, missing = 0;
  const lines = rec.ing.map((ing) => {
    const p = priceIngredient(ing, ing.q * factor);
    if (!ing.b) { if (p) { total += p.cost; saved += p.saved || 0; if (p.kind === "offer") onOffer++; } else missing++; }
    return { ing, p, qty: ing.q * factor };
  });
  return { rec, portions, lines, total, saved, onOffer, missing, perPortion: total / Math.max(1, portions) };
}

// ---------- regelbaseret valg af retter ----------
function score(pr, mp) {
  let sc = pr.perPortion * 4;                       // pris pr. portion vejer mest (budget!)
  sc -= pr.saved * 0.3;                             // tilbud trækker op
  if (mp.like[pr.rec.id]) sc -= 15;                 // du kan lide retten
  const favs = typeof favoriteKeys === "function" ? favoriteKeys() : [];
  for (const { ing } of pr.lines) if (favs.some((k) => matchSpec(k, ing.s))) sc -= 3;   // du køber tit ingrediensen
  if (mp.done[pr.rec.id] && Date.now() - mp.done[pr.rec.id] < 7 * 864e5) sc += 25;     // lavet for nylig
  if (pr.rec.tags.includes("meal prep") || pr.rec.tags.includes("gryderet")) sc -= 2;  // god til meal prep
  return sc;
}

/** "Jeg spiser ikke": hele retten droppes, hvis navnet eller hovedingrediensen (den første) passer.
    Ellers fjernes kun den ingrediens (fx parmesan på pastaen). */
function applyAvoid(rec, words) {
  if (!words.length) return rec;
  const hit = (t) => words.some((w) => t.toLowerCase().includes(w));
  if (hit(rec.n) || hit(rec.ing[0].n)) return null;
  return { ...rec, ing: rec.ing.filter((i) => !hit(i.n)) };
}
const avoidWords = (s) => (s.avoid || "").toLowerCase().split(/[,;\n]/).map((w) => w.trim()).filter((w) => w.length > 1);

function pick(kind, portions, used, typeCount, mp) {
  const words = avoidWords(planSettings());
  const cands = M.recipes.filter((r) => (r.m || "aften") === kind && !mp.dislike[r.id] && !used.has(r.id) && !M.swapped.has(r.id))
    .map((r) => applyAvoid(r, words)).filter(Boolean)
    .map((r) => priceRecipe(r, portions)).filter((p) => !p.missing)
    .map((p) => ({ p, s: score(p, mp) })).sort((a, b) => a.s - b.s);
  for (const { p } of cands) {
    if (kind === "aften" && (typeCount[p.rec.type] || 0) >= 2) continue;   // variation
    return p;
  }
  return cands[0]?.p || null;
}

/** Laver ugens plan: aftensmad i "batches" (meal prep) og frokost-rotation. */
function buildWeek(s, st, mp) {
  const used = new Set(), typeCount = {};
  const meals = [];   // { kind, days:[i], portions, pr }
  // Aftensmad: saml hjemme-dage i grupper af s.prep dage. Dage med gæster laves for sig.
  if (s.dinner) {
    let batch = null;
    st.forEach((d, i) => {
      if (!d.dinner) { batch = null; return; }
      const portions = s.persons + (d.guests || 0);
      const lunchFromLeftovers = s.leftovers && s.lunch && st[i + 1]?.lunch ? s.persons : 0;
      if (!batch || batch.days.length >= s.prep || d.guests || batch.guests) {
        batch = { kind: "aften", days: [i], portions: portions + lunchFromLeftovers, guests: !!d.guests };
        meals.push(batch);
      } else { batch.days.push(i); batch.portions += portions + lunchFromLeftovers; }
    });
  }
  // Frokost: dage hjemme, minus dem der dækkes af rester. Samme pålæg ca. 3 dage i træk.
  if (s.lunch) {
    const covered = new Set();
    if (s.leftovers && s.dinner) st.forEach((d, i) => { if (d.dinner && st[i + 1]?.lunch) covered.add(i + 1); });
    // Samme pålæg op til 4 dage (et rugbrød holder ca. så længe). 7 dage -> 4 + 3, ikke 3 + 3 + 1.
    const lunchDays = st.map((d, i) => i).filter((i) => st[i].lunch && !covered.has(i));
    const groups = Math.ceil(lunchDays.length / 4);
    const size = Math.ceil(lunchDays.length / Math.max(1, groups));
    for (let g = 0; g < groups; g++) {
      const days = lunchDays.slice(g * size, (g + 1) * size);
      if (days.length) meals.push({ kind: "frokost", days, portions: days.reduce((n, i) => n + s.persons + (st[i].guests || 0), 0) });
    }
    for (const i of covered) meals.push({ kind: "rester", days: [i], portions: s.persons });
  }
  // En enkelt aftensmad til sidst lægges sammen med dagene før (ét madlavningsdag mindre).
  const dinners = meals.filter((m) => m.kind === "aften");
  const last = dinners[dinners.length - 1], prev = dinners[dinners.length - 2];
  if (last && prev && last.days.length === 1 && !last.guests && !prev.guests && last.days[0] === prev.days[prev.days.length - 1] + 1 && s.prep > 1) {
    prev.days.push(last.days[0]); prev.portions += last.portions; meals.splice(meals.indexOf(last), 1);
  }
  for (const m of meals) {
    if (m.kind === "rester") continue;
    const size = s.big ? 1.3 : 1;                       // store portioner: 30 % mere mad
    m.pr = pick(m.kind, Math.max(1, Math.round(m.portions * size * 10) / 10), used, typeCount, mp);
    if (m.pr) { m.pr.portions = m.portions; m.pr.perPortion = m.pr.total / m.portions; }
    if (m.pr) { used.add(m.pr.rec.id); typeCount[m.pr.rec.type] = (typeCount[m.pr.rec.type] || 0) + 1; }
  }
  return meals;
}

/** Samlet indkøb: læg ens ingredienser sammen på tværs af retter (fx rugbrød, løg, æg). */
function shoppingList(meals) {
  const agg = new Map();
  for (const m of meals) {
    if (!m.pr) continue;
    for (const { ing, qty } of m.pr.lines) {
      if (ing.b) continue;
      const key = ing.n.toLowerCase().split(/[ /(]/)[0] + "|" + ing.u;
      const a = agg.get(key);
      if (a) { a.qty += qty; a.for.push(m.pr.rec.n); } else agg.set(key, { ing, qty, for: [m.pr.rec.n] });
    }
  }
  const items = [...agg.values()].map((a) => ({ ...a, p: priceIngredient(a.ing, a.qty) }));
  const total = items.reduce((sum, x) => sum + (x.p ? x.p.cost : 0), 0);
  const saved = items.reduce((sum, x) => sum + (x.p?.saved || 0), 0);
  return { items, total, saved };
}

// ---------- budget ----------
const weekly = (monthly) => monthly * 12 / 52;
function spentThisMonth() {
  if (typeof receipts !== "function") return null;
  const m = new Date().toISOString().slice(0, 7);
  return receipts().filter((r) => (r.date || "").startsWith(m)).reduce((s, r) => s + r.items.reduce((a, i) => a + i.p, 0), 0);
}

// ---------- visning ----------
const chainName = (c) => c === "rema" ? "Rema 1000" : (D.meta.chains[c]?.name || c);
const fmtQty = (q, u) => u === "stk" ? `${Math.ceil(q - 0.05)} stk` : q >= 1000 ? `${kr0(+(q / 1000).toFixed(2))} ${u === "g" ? "kg" : "l"}` : `${Math.round(q)} ${u}`;
const dayShort = (d) => d.toLocaleDateString("da-DK", { weekday: "short", day: "numeric", month: "numeric" });

function whereText(p) {
  const n = near.nearest[p.chain];
  return p.kind === "offer"
    ? `<span class="tag offer">Tilbud</span>${esc(chainName(p.chain))}${n ? " (" + km(n.d) + ")" : ""}: ${esc(p.name)}${p.packs > 1 ? " × " + p.packs : ""}${p.saved ? " – spar " + kr(p.saved) + " kr" : ""}`
    : `Rema 1000${n ? " (" + km(n.d) + ")" : ""}: ${esc(p.name)} ${esc(p.under || "")}${p.packs > 1 ? " × " + p.packs : ""}${p.camp ? ' <span class="tag offer">Tilbud</span>' : " (normalpris)"}`;
}

function ingLine({ ing, p, qty }) {
  const amount = fmtQty(qty, ing.u);
  if (ing.b) return `<li class="basis"><span>${esc(ing.n)} <span class="muted">${amount}</span></span><span class="muted">har du nok</span></li>`;
  if (!p) return `<li><span>${esc(ing.n)} <span class="muted">${amount}</span></span><span class="muted">ikke fundet</span></li>`;
  return `<li><span>${esc(ing.n)} <span class="muted">${amount}</span></span><b>${kr(p.cost)} kr</b><span class="where">${whereText(p)}</span></li>`;
}

function mealBlock(m, wk) {
  const when = m.days.map((i) => DAYS[i].slice(0, 3).toLowerCase()).join(" + ");
  if (m.kind === "rester") return `<div class="card2 slim"><b>🥡 ${esc(DAYS[m.days[0]])} frokost:</b> rester fra aftensmaden dagen før</div>`;
  if (!m.pr) return `<div class="card2 slim">Ingen ret fundet til ${when}.</div>`;
  const pr = m.pr, mp = mealPrefs();
  const icon = m.kind === "frokost" ? "🥪" : "🍽️";
  const label = m.kind === "frokost" ? "Frokost" : "Aftensmad";
  const prepTxt = m.kind === "aften" && m.days.length > 1 ? ` · lav det ${DAYS[m.days[0]].toLowerCase()}, spis ${m.days.length} dage` : "";
  return `<article class="card2">
    <div class="muted">${icon} ${label} – ${when}${prepTxt}${m.guests ? " · 👥 med gæster" : ""}</div>
    <h3>${esc(pr.rec.n)}</h3>
    <div class="kpi"><span class="big">${kr(pr.total)} kr</span><span class="muted">${pr.portions} portioner · ${kr(pr.perPortion)} kr pr. portion · ${pr.rec.tid} min</span></div>
    <div>${pr.onOffer ? `<span class="tag offer">${pr.onOffer} ting på tilbud</span>` : ""}${mp.like[pr.rec.id] ? '<span class="tag">👍</span>' : ""}</div>
    <details><summary>Ingredienser</summary><ul class="ing">${pr.lines.map(ingLine).join("")}</ul></details>
    <div class="btnrow">
      <button class="btn small" data-meal-like="${esc(pr.rec.id)}">👍</button>
      <button class="btn small" data-meal-dislike="${esc(pr.rec.id)}">👎 Aldrig</button>
      <button class="btn small" data-meal-swap="${esc(pr.rec.id)}">🔄 Byt</button>
    </div></article>`;
}

function budgetBar(cost, budgetW, goalW) {
  const max = Math.max(cost, budgetW) * 1.05;
  const pctOf = (v) => Math.min(100, v / max * 100);
  const color = cost <= goalW ? "#16a34a" : cost <= budgetW ? "#f59e0b" : "#dc2626";
  return `<div class="budget"><div class="budget-track"><i style="width:${pctOf(cost)}%;background:${color}"></i>
      <span class="mark" style="left:${pctOf(goalW)}%" title="Mål"></span><span class="mark b" style="left:${pctOf(budgetW)}%" title="Budget"></span></div>
    <div class="budget-legend"><span>Mål ${kr0(Math.round(goalW))} kr</span><span>Budget ${kr0(Math.round(budgetW))} kr</span></div></div>`;
}

async function renderMeals() {
  const el = $("#meals");
  if (!M.recipes) {
    el.innerHTML = `<p class="lead">Henter opskrifter …</p>`;
    try { M.recipes = await (await fetch("data/recipes.json", { cache: "no-cache" })).json(); }
    catch { el.innerHTML = `<p class="lead">Kunne ikke hente opskrifter.</p>`; return; }
  }
  const s = planSettings(), mp = mealPrefs();
  const wk = planWeek(s);
  SHOP_TS = wk.shopDate.getTime();
  const key = isoDay(wk.monday);
  const st = weekState(key);
  const meals = buildWeek(s, st, mp);
  const shop = shoppingList(meals);
  M.lastMeals = meals; M.lastShop = shop; M.weekKey = key;

  const eaten = st.reduce((n, d) => n + (s.lunch && d.lunch ? 1 : 0) + (s.dinner && d.dinner ? 1 : 0), 0);
  const bW = weekly(s.budget), gW = weekly(s.goal);
  const month = shop.total * 52 / 12;
  const spent = spentThisMonth();
  const verdict = shop.total <= gW ? `✅ Under dit mål – ca. ${kr0(Math.round(month))} kr om måneden.`
    : shop.total <= bW ? `🟡 Inden for budget, men over målet. Ca. ${kr0(Math.round(month))} kr om måneden.`
    : `🔴 Over budget. Prøv billigere retter (🔄 Byt) eller flere dage med rester.`;
  const placeTxt = hasPlace() ? "" : `<div class="card2"><b>Tip:</b> vælg et sted eller din rute på forsiden, så bruges tilbud nær dig. Lige nu regnes med Rema 1000's normalpriser.</div>`;

  el.innerHTML = `
    <h2 class="page-h">🍲 Ugeplan & budget</h2>
    <p class="lead">Uge fra ${esc(dayShort(wk.days[0]))} til ${esc(dayShort(wk.days[6]))}. Du handler ${s.shop === "today" ? "i dag" : esc(wk.shopDate.toLocaleDateString("da-DK", { weekday: "long", day: "numeric", month: "long" }))}.</p>
    ${placeTxt}
    <div class="card2">
      <div class="kpi"><span class="big">${kr(shop.total)} kr</span><span class="muted">for ugen · ${eaten} måltider · ${kr(shop.total / Math.max(1, eaten * s.persons))} kr pr. måltid${shop.saved > 1 ? ` · spar ${kr(shop.saved)} kr på tilbud` : ""}</span></div>
      ${budgetBar(shop.total, bW, gW)}
      <p style="margin:6px 0 0">${verdict}</p>
      ${spent != null && spent > 0 ? `<p class="muted" style="margin:4px 0 0">Brugt i ${new Date().toLocaleDateString("da-DK", { month: "long" })} (fra dine kvitteringer): <b>${kr(spent)} kr</b> af ${kr0(s.budget)} kr.</p>` : ""}
      <div class="btnrow"><button class="btn primary" data-week-shop="1">🧾 Læg ugens indkøb på listen</button></div>
    </div>

    <details class="card2" ${localStorage.getItem("tj_plan_settings") ? "" : "open"}>
      <summary><b>⚙️ Mine indstillinger</b> <span class="muted">${kr0(s.budget)} kr/md · mål ${kr0(s.goal)} kr · ${s.persons} pers.</span></summary>
      <div class="settings">
        <label>Budget pr. måned <input type="number" inputmode="numeric" data-set="budget" value="${s.budget}" min="0" step="100"> kr</label>
        <label>Mit mål pr. måned <input type="number" inputmode="numeric" data-set="goal" value="${s.goal}" min="0" step="100"> kr</label>
        <label>Personer <select data-set="persons">${[1, 2, 3, 4, 5, 6].map((n) => `<option ${s.persons === n ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        <label>Aftensmad laves til <select data-set="prep">${[1, 2, 3, 4].map((n) => `<option value="${n}" ${s.prep === n ? "selected" : ""}>${n} dag${n > 1 ? "e" : ""} ad gangen</option>`).join("")}</select></label>
        <label class="check"><input type="checkbox" data-set="lunch" ${s.lunch ? "checked" : ""}> Frokost (rugbrød med pålæg)</label>
        <label class="check"><input type="checkbox" data-set="dinner" ${s.dinner ? "checked" : ""}> Aftensmad</label>
        <label class="check"><input type="checkbox" data-set="big" ${s.big ? "checked" : ""}> Store portioner (+30 % mad)</label>
        <label class="check"><input type="checkbox" data-set="leftovers" ${s.leftovers ? "checked" : ""}> Rester fra aftensmad til frokost dagen efter</label>
        <label>Jeg handler <select data-set="shop"><option value="sunday" ${s.shop === "sunday" ? "selected" : ""}>søndag til hele næste uge</option><option value="today" ${s.shop === "today" ? "selected" : ""}>i dag til resten af denne uge</option></select></label>
        <label>Jeg spiser ikke <input type="text" data-set="avoid" value="${esc(s.avoid || "")}" placeholder="fx parmesan, tomatsuppe, laks"></label>
        <p class="muted">Skriv ord adskilt med komma. Retter med ordet i navnet eller som hovedingrediens fjernes. Ellers tages kun ingrediensen ud.</p>
        <p class="muted">Ingen morgenmad i planen. Alt gemmes kun på din telefon.</p>
      </div>
    </details>

    <div class="card2">
      <h3>📅 Hvilke dage spiser du hjemme?</h3>
      <p class="muted">Tryk for at slå frokost eller aftensmad fra (fx når du spiser ude). Tilføj gæster på en dag.</p>
      <div class="week">${st.map((d, i) => `<div class="wday">
        <span class="wname">${esc(dayShort(wk.days[i]))}</span>
        ${s.lunch ? `<button class="chip" data-wk="lunch" data-i="${i}" aria-pressed="${d.lunch}">🥪 Frokost</button>` : ""}
        ${s.dinner ? `<button class="chip" data-wk="dinner" data-i="${i}" aria-pressed="${d.dinner}">🍽️ Aften</button>` : ""}
        <span class="guests"><button class="btn small" data-wk="g-" data-i="${i}" aria-label="Færre gæster">−</button><span>👥 ${d.guests || 0}</span><button class="btn small" data-wk="g+" data-i="${i}" aria-label="Flere gæster">+</button></span>
      </div>`).join("")}</div>
    </div>

    <h2 class="page-h">Ugens retter</h2>
    ${meals.slice().sort((a, b) => a.days[0] - b.days[0] || (a.kind === "frokost" ? -1 : 1)).map((m) => mealBlock(m, wk)).join("") || `<p class="lead">Ingen måltider valgt.</p>`}

    <details class="card2"><summary><b>🧾 Samlet indkøbsliste (${shop.items.length} varer)</b></summary>
      <ul class="ing">${shop.items.map((x) => x.p ? `<li><span>${esc(x.ing.n)} <span class="muted">${fmtQty(x.qty, x.ing.u)}</span></span><b>${kr(x.p.cost)} kr</b><span class="where">${whereText(x.p)} · til ${esc([...new Set(x.for)].join(", "))}</span></li>`
        : `<li><span>${esc(x.ing.n)}</span><span class="muted">ikke fundet</span></li>`).join("")}</ul>
    </details>
    ${Object.keys(mp.dislike).length ? `<p class="lead">${Object.keys(mp.dislike).length} ret(ter) er skjult med 👎. <button class="btn small" data-meal-reset="1">Vis dem igen</button></p>` : ""}`;
}

function addShopToList() {
  let n = 0;
  for (const x of M.lastShop.items) {
    const p = x.p; if (!p) continue;
    if (p.kind === "offer") {
      const ex = list.find((i) => i.id === p.o.id);
      if (ex) { ex.qty = Math.max(ex.qty, p.packs); continue; }
      const ev = finalEval(p.o);
      list.push({ id: p.o.id, qty: p.packs, s: { h: p.o.h, d: sizeText(p.o), p: p.o.p, c: p.o.c, t: p.o.t,
        kr: p.o.b && ev.label !== "notreal" && p.o.b.kr > 0 ? p.o.b.kr : 0, url: p.o.url, img: D.images[p.o.id] || "" } });
    } else {
      const id = "rema:" + p.name;
      const ex = list.find((i) => i.id === id);
      if (ex) { ex.qty = Math.max(ex.qty, p.packs); continue; }
      list.push({ id, qty: p.packs, s: { h: p.name, d: p.under || "", p: p.cost / p.packs, c: "rema",
        t: new Date(Date.now() + 14 * 864e5).toISOString(), kr: 0, url: "https://shop.rema1000.dk/", img: "" } });
    }
    n++;
  }
  saveList();
  const mp = mealPrefs();
  for (const m of M.lastMeals) if (m.pr) mp.done[m.pr.rec.id] = Date.now();
  saveMealPrefs(mp);
  return n;
}

document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-wk],[data-week-shop],[data-meal-like],[data-meal-dislike],[data-meal-swap],[data-meal-reset]");
  if (!t || !$("#meals").contains(t)) return;
  const mp = mealPrefs();
  if (t.dataset.wk) {
    const st = weekState(M.weekKey), d = st[+t.dataset.i];
    if (t.dataset.wk === "lunch") d.lunch = !d.lunch;
    if (t.dataset.wk === "dinner") d.dinner = !d.dinner;
    if (t.dataset.wk === "g+") d.guests = (d.guests || 0) + 1;
    if (t.dataset.wk === "g-") d.guests = Math.max(0, (d.guests || 0) - 1);
    saveWeekState(M.weekKey, st);
  }
  if (t.dataset.weekShop) { const n = addShopToList(); toast(`${n} varer lagt på indkøbslisten.`); return; }
  if (t.dataset.mealLike) { const id = t.dataset.mealLike; if (mp.like[id]) delete mp.like[id]; else mp.like[id] = 1; delete mp.dislike[id]; }
  if (t.dataset.mealDislike) { const id = t.dataset.mealDislike; mp.dislike[id] = 1; delete mp.like[id]; }
  if (t.dataset.mealSwap) M.swapped.add(t.dataset.mealSwap);
  if (t.dataset.mealReset) { mp.dislike = {}; M.swapped.clear(); }
  saveMealPrefs(mp);
  const y = window.scrollY; renderMeals().then(() => window.scrollTo(0, y));
});

document.addEventListener("change", (e) => {
  const t = e.target.closest("[data-set]");
  if (!t || !$("#meals").contains(t)) return;
  const s = planSettings(), k = t.dataset.set;
  s[k] = t.type === "checkbox" ? t.checked : (["budget", "goal", "persons", "prep"].includes(k) ? +t.value : t.value);
  savePlanSettings(s);
  const y = window.scrollY; renderMeals().then(() => window.scrollTo(0, y));
});

VIEWS.meals = { render: renderMeals };

/* Tilbudsjagt – alt kører i browseren.
   Valg, placering og indkøbsliste gemmes kun på telefonen (localStorage).
   Adresser og ruter slås op hos OpenStreetMap (Nominatim / FOSSGIS), postnumre lokalt. */
"use strict";

// ---------- indstillinger ----------
const LABELS = { good: "Godt tilbud", ok: "OK tilbud", notreal: "Ikke et rigtigt tilbud", unknown: "Ukendt" };
const LABEL_RANK = { good: 0, ok: 1, unknown: 2, notreal: 3 };
const UNIT_TXT = { kg: "kg", l: "l", stk: "stk" };
const PAGE = 24;
const CHEAPER_ELSEWHERE = 0.05;
const KM_STEPS = [0.3, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50];

// Dagligvarer i prioriteret rækkefølge (kød, grønt og tørvarer først).
const CAT_TIER = {
  "Kød & fisk": 0, "Frugt & grønt": 0, "Kolonial": 0,
  "Mejeri & ost": 1, "Brød & bager": 1, "Køl & pålæg": 1, "Frost": 1,
  "Drikkevarer": 2, "Slik & snacks": 2, "Husholdning": 3, "Personlig pleje": 3, "Baby": 3, "Andet": 4,
};
const CAT_CHIPS = [
  ["grocery", "🥩🥦 Dagligvarer"], ["Kød & fisk", "🥩 Kød & fisk"], ["Frugt & grønt", "🥦 Frugt & grønt"],
  ["Kolonial", "🍝 Tørvarer"], ["Mejeri & ost", "🧀 Mejeri"], ["Brød & bager", "🍞 Brød"], ["Køl & pålæg", "🥓 Pålæg"],
  ["Frost", "🧊 Frost"], ["Drikkevarer", "🥤 Drikke"], ["Slik & snacks", "🍫 Slik"], ["Husholdning", "🧻 Husholdning"],
  ["Personlig pleje", "🧴 Pleje"], ["Baby", "👶 Baby"], ["Andet", "Andet"], ["all", "Alt"],
];
const CAT_ICON = { "Kød & fisk": "🥩", "Frugt & grønt": "🥦", "Kolonial": "🍝", "Mejeri & ost": "🧀", "Brød & bager": "🍞",
  "Køl & pålæg": "🥓", "Frost": "🧊", "Drikkevarer": "🥤", "Slik & snacks": "🍫", "Husholdning": "🧻", "Personlig pleje": "🧴", "Baby": "👶" };

// ---------- små hjælpere ----------
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const kr = (n) => n == null ? "–" : n.toLocaleString("da-DK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const kr0 = (n) => n.toLocaleString("da-DK", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
const pct = (x) => Math.round(x * 100) + " %";
const km = (d) => d < 1 ? Math.round(d * 1000 / 10) * 10 + " m" : d.toLocaleString("da-DK", { maximumFractionDigits: 1 }) + " km";
const ts = (iso) => Date.parse(String(iso).replace(/\+0000$/, "Z"));
const day = (iso) => new Date(ts(iso)).toLocaleDateString("da-DK", { weekday: "short", day: "numeric", month: "short" });

// ---------- tilstand ----------
const D = { meta: null, offers: [], byId: new Map(), catalogs: new Map(), stores: [], postcodes: null, images: {} };
const prefs = Object.assign({
  mode: "near", addr: "", loc: null, radius: 3, from: null, to: null, travel: "bike", detour: 1,
  chains: null, cat: "grocery", onlyGood: false, sort: "best",
}, JSON.parse(localStorage.getItem("tj_prefs") || "{}"));
if (prefs.zip && !prefs.addr) prefs.addr = prefs.zip; // fra den gamle version
let list = JSON.parse(localStorage.getItem("tj_list") || "[]");
let route = null;          // [[lat,lng], ...] for ruten
let shown = PAGE;
let near = { storeIds: new Set(), nearest: {}, limit: 0 };

const savePrefs = () => localStorage.setItem("tj_prefs", JSON.stringify(prefs));
const saveList = () => { localStorage.setItem("tj_list", JSON.stringify(list)); $("#list-count").textContent = list.length; };
const limitKm = () => prefs.mode === "route" ? prefs.detour : prefs.radius;
const hasPlace = () => prefs.mode === "route" ? !!route : !!prefs.loc;

// ---------- geografi ----------
function dist(aLat, aLng, bLat, bLng) {
  const R = 6371, r = Math.PI / 180;
  const dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Afstand (km) fra et punkt til ruten. Flad tilnærmelse – fint inden for Danmark. */
function distToRoute(lat, lng) {
  const kx = 111.32 * Math.cos(lat * Math.PI / 180), ky = 110.57;
  let best = Infinity;
  for (let i = 1; i < route.length; i++) {
    const [aLat, aLng] = route[i - 1], [bLat, bLng] = route[i];
    const ax = (aLng - lng) * kx, ay = (aLat - lat) * ky, bx = (bLng - lng) * kx, by = (bLat - lat) * ky;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    let t = l2 ? -(ax * dx + ay * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = ax + t * dx, py = ay + t * dy;
    best = Math.min(best, Math.hypot(px, py));
  }
  return best;
}

function computeNear() {
  near = { storeIds: new Set(), nearest: {}, limit: limitKm() };
  if (!hasPlace()) return;
  for (const s of D.stores) {
    s.d = prefs.mode === "route" ? distToRoute(s.lat, s.lng) : dist(prefs.loc.lat, prefs.loc.lng, s.lat, s.lng);
    const n = near.nearest[s.chain];
    if (!n || s.d < n.d) near.nearest[s.chain] = s;
    if (s.d <= near.limit) near.storeIds.add(s.id);
  }
}

function catalogNearby(catIds) {
  if (Array.isArray(catIds)) return catIds.some(catalogNearby);
  const c = D.catalogs.get(catIds);
  if (!c) return false;
  if (c.all) { const n = near.nearest[c.c]; return !!n && n.d <= near.limit; }
  return (c.s || []).some((id) => near.storeIds.has(id));
}

// ---------- data ----------
/** Pakker den komprimerede offers.json ud (se _site_offers i scraper/run_weekly.py). */
function unpack(o, all) {
  const cat = D.catalogs.get(o.k[0]) || {};
  const m = o.m;
  return Object.assign(o, {
    f: o.f || cat.f, t: o.t || cat.t,
    url: (cat.u || "https://etilbudsavis.dk/") + (o.pg ? "&page=" + o.pg : ""),
    r: { market: m && { name: m.n, under: m.s, up: m.up, unit: m.un, conf: m.cf / 100, basis: !!m.ok }, hist: o.hi, low: o.lo },
    alt: (o.alt || []).map(([i, c]) => [all[i].id, c / 100]),
    d: o.d || "",
  });
}

const up = (o) => o.u2 ?? o.u1;

/** Pakningsstørrelse som tekst, fx "400 g", "1,5 l", "10 stk". */
function sizeText(o) {
  if (!o.u || !o.u1 || !o.u2) return "";
  const a1 = o.p / o.u2, a2 = o.p / o.u1;
  const fmt = (a) => {
    if (o.u === "kg") return a < 1 ? Math.round(a * 1000) + " g" : kr0(+a.toFixed(2)) + " kg";
    if (o.u === "l") return a < 1 ? Math.round(a * 100) + " cl" : kr0(+a.toFixed(2)) + " l";
    return Math.round(a) + " stk";
  };
  return Math.abs(a2 - a1) / a2 > 0.03 ? `${fmt(a1)}–${fmt(a2)}` : fmt(a1);
}

function unitPrice(o) {
  if (!o.u || !up(o)) return "";
  const lo = o.u1, hi = o.u2;
  return `${lo && hi && hi > lo * 1.02 ? kr(lo) + "–" + kr(hi) : kr(hi ?? lo)} kr/${UNIT_TXT[o.u]}`;
}

/** Normalprisen for netop denne pakke (den vi regner besparelsen ud fra). */
function normalPrice(o) {
  if (!o.b) return null;
  if (o.b.k === "pre") return o.pp;
  if (o.b.kr != null) return o.p + o.b.kr;
  return null;
}

function basisText(o) {
  const b = o.b, r = o.r || {};
  if (!b) return "";
  if (b.k === "market") return `normalprisen hos Rema 1000 (${esc(r.market.name)}: ${kr(r.market.up)} kr/${UNIT_TXT[r.market.unit]})`;
  if (b.k === "pre") return `kædens egen før-pris (${kr(o.pp)} kr)`;
  if (b.k === "low") return `kædens laveste pris de seneste ${r.low.days} dage`;
  if (b.k === "hist") return `gennemsnittet i ${r.hist.n} tidligere uger`;
  return "";
}

function noteText(code, o) {
  switch (code) {
    case "fixed": {
      const days = Math.round((ts(o.t) - ts(o.f)) / 864e5);
      return `Prisen gælder i ${days} dage – længere end de 10 dage, et tilbud normalt må vare. Det er reelt en fast pris.`;
    }
    case "pre_law":
      return `Før-prisen (${kr(o.pp)} kr) er højere end kædens laveste pris de seneste ${o.r.low.days} dage. Det ser ud til at stride mod reglen om før-priser.`;
    case "pre_market": return "Før-prisen ligger over normalprisen hos Rema 1000 – den kan være pustet.";
    case "not_lower": return "Prisen er ikke reelt lavere end normalprisen.";
    case "hist_often": return "Varen har ofte samme eller lavere pris – ikke et særligt tilbud.";
    case "hist_low": return "Laveste pris vi har set for varen.";
    default: return "";
  }
}

// ---------- vurdering i browseren (andre kæder i nærheden) ----------
function finalEval(o) {
  let label = o.lb, cheaper = null;
  const alts = [];
  for (const [id, conf] of o.alt || []) {
    const a = D.byId.get(id);
    if (!a || a.u !== o.u || !up(a) || !catalogNearby(a.k)) continue;
    alts.push({ a, conf });
    if (up(a) < up(o) * (1 - CHEAPER_ELSEWHERE) && conf >= 0.75 && (!cheaper || up(a) < up(cheaper.a))) cheaper = { a, conf };
  }
  if (cheaper) label = "notreal";
  return { label, cheaper, alts };
}

// ---------- filtrering og sortering ----------
const norm = (s) => (s || "").toLowerCase();

function catOk(c) {
  if (prefs.cat === "all") return true;
  if (prefs.cat === "grocery") return (CAT_TIER[c] ?? 9) <= 1;
  return c === prefs.cat;
}

function visibleOffers() {
  const now = Date.now();
  const q = norm($("#q").value).split(/\s+/).filter(Boolean);
  const res = [];
  for (const o of D.offers) {
    if (ts(o.t) < now) continue;
    if (prefs.chains && !prefs.chains.includes(o.c)) continue;
    if (!q.length && !catOk(o.cat)) continue;            // søgning leder i alle kategorier
    if (hasPlace() && !catalogNearby(o.k)) continue;
    if (q.length && !q.every((w) => norm(o.h + " " + o.d + " " + o.cat).includes(w))) continue;
    const ev = finalEval(o);
    if (prefs.onlyGood && ev.label !== "good") continue;
    res.push({ o, ev, fav: typeof favMatch === "function" ? favMatch(o) : null });
  }
  const sort = q.length && prefs.sort === "best" ? "unit" : prefs.sort;
  const save = (x) => (x.ev.label === "notreal" || !x.o.b) ? -1 : x.o.b.pct;
  res.sort((x, y) => {
    if (sort === "unit") return (up(x.o) ?? 1e9) - (up(y.o) ?? 1e9);
    if (sort === "price") return x.o.p - y.o.p;
    return (LABEL_RANK[x.ev.label] - LABEL_RANK[y.ev.label])
      || ((y.fav ? 1 : 0) - (x.fav ? 1 : 0))                 // varer du plejer at købe først
      || ((CAT_TIER[x.o.cat] ?? 9) - (CAT_TIER[y.o.cat] ?? 9))
      || (save(y) - save(x));
  });
  return res;
}

// ---------- visning: kort ----------
function imgHtml(o, cls = "") {
  const src = D.images[o.id];
  return src ? `<img class="${cls}" src="${esc(src)}" alt="" loading="lazy" decoding="async">`
    : `<span class="ph">${CAT_ICON[o.cat] || "🛒"}</span>`;
}

function tile({ o, ev, fav }) {
  const chain = D.meta.chains[o.c] || { name: o.c, color: "#ccc" };
  const n = near.nearest[o.c];
  const inList = list.some((x) => x.id === o.id);
  const normal = normalPrice(o);
  let save;
  if (ev.cheaper) save = `<div class="save bad">Billigere hos ${esc(D.meta.chains[ev.cheaper.a.c]?.name)}</div>`;
  else if (o.b && ev.label !== "notreal" && o.b.pct > 0) save = `<div class="save">Spar ${o.b.kr != null ? kr(o.b.kr) + " kr · " : ""}${pct(o.b.pct)}</div>`;
  else if (ev.label === "notreal") save = `<div class="save bad">Ingen reel besparelse</div>`;
  else save = `<div class="save none">${unitPrice(o) || "Ingen normalpris endnu"}</div>`;
  return `<article class="tile" data-open="${esc(o.id)}">
    <div class="img">${imgHtml(o)}
      <span class="badge l-${ev.label}">${LABELS[ev.label]}</span>
      ${fav ? `<span class="favbadge" title="Du plejer at købe ${esc(fav.n)}">⭐ Du køber tit</span>` : ""}
      <button class="addbtn${inList ? " in" : ""}" data-add="${esc(o.id)}" aria-label="${inList ? "Fjern fra liste" : "Føj til liste"}">${inList ? "✓" : "+"}</button>
    </div>
    <div class="body">
      <div class="chainline"><span class="dot" style="background:${esc(chain.color)}"></span><b>${esc(chain.name)}</b>${n ? " · " + km(n.d) : ""}</div>
      <h3>${esc(o.h)}</h3>
      <div class="size">${esc(sizeText(o))}</div>
      <div class="pricerow"><span class="price">${kr(o.p)}</span>${normal && normal > o.p && ev.label !== "notreal" ? `<span class="normal">${kr(normal)}</span>` : ""}</div>
      ${save}
    </div>
  </article>`;
}

function openSheet(id) {
  const o = D.byId.get(id); if (!o) return;
  const ev = finalEval(o);
  const chain = D.meta.chains[o.c] || { name: o.c };
  const n = near.nearest[o.c];
  const r = o.r || {};
  const inList = list.some((x) => x.id === o.id);
  const normal = normalPrice(o);

  let big;
  if (ev.cheaper) big = `<div class="bigsave bad"><div class="v">Billigere hos ${esc(D.meta.chains[ev.cheaper.a.c]?.name)}</div>${esc(ev.cheaper.a.h)}: ${unitPrice(ev.cheaper.a)}</div>`;
  else if (o.b && ev.label !== "notreal" && o.b.pct > 0)
    big = `<div class="bigsave"><div class="v">Du sparer ${o.b.kr != null ? kr(o.b.kr) + " kr (" + pct(o.b.pct) + ")" : pct(o.b.pct)}</div>
      ${normal ? `Normalpris ca. ${kr(normal)} kr – ` : ""}regnet ud fra ${basisText(o)}.</div>`;
  else if (ev.label === "notreal") big = `<div class="bigsave bad"><div class="v">Ingen reel besparelse</div>${o.b ? "Sammenlignet med " + basisText(o) + "." : ""}</div>`;
  else big = `<div class="bigsave unk"><div class="v">Ukendt</div>Vi har ikke nok prisdata på varen endnu.</div>`;

  const why = [];
  if (r.market) why.push(`Normalpris hos Rema 1000: <b>${kr(r.market.up)} kr/${UNIT_TXT[r.market.unit]}</b> – ${esc(r.market.name)} ${esc(r.market.under || "")} (match ${pct(r.market.conf)}${r.market.basis ? "" : ", for usikker til at regne besparelse"})`);
  if (o.pp) why.push(`Før-pris i avisen: ${kr(o.pp)} kr. Efter loven skal den være kædens laveste pris de seneste 30 dage.`);
  if (r.low) why.push(`Kædens laveste pris de seneste ${r.low.days} dage: ${kr(r.low.up)} kr/${UNIT_TXT[o.u]} (${esc(r.low.date)})`);
  if (r.hist) why.push(`Prishistorik (${r.hist.n} målinger): laveste ${kr(r.hist.min)}, gennemsnit ${kr(r.hist.avg)} kr/${UNIT_TXT[o.u]}`);
  for (const { a, conf } of ev.alts.slice(0, 4)) {
    const an = near.nearest[a.c];
    why.push(`${esc(D.meta.chains[a.c]?.name || a.c)}${an ? " (" + km(an.d) + ")" : ""}: ${esc(a.h)} – ${unitPrice(a)} (match ${pct(conf)})`);
  }
  if (!ev.alts.length) why.push("Andre kæder i nærheden: ingen tilsvarende vare denne uge.");
  for (const code of o.n || []) { const t = noteText(code, o); if (t) why.push(t); }

  const future = ts(o.f) > Date.now();
  $("#sheet-body").innerHTML = `
    ${D.images[o.id] ? `<img class="sheet-img" src="${esc(D.images[o.id])}" alt="">` : ""}
    <span class="badge l-${ev.label}" style="position:static">${LABELS[ev.label]}</span>
    <h2 id="sheet-title">${esc(o.h)}</h2>
    <div class="pricerow"><span class="price">${kr(o.p)} kr</span><span class="muted">${esc(sizeText(o))} · ${unitPrice(o)}</span></div>
    ${big}
    <p class="muted">${esc(o.d)}</p>
    <p><b>${esc(chain.name)}</b>${n ? ` – nærmeste: ${esc(n.street)}, ${km(n.d)}${prefs.mode === "route" ? " fra ruten" : ""}` : ""}<br>
       ${future ? "Fra " + day(o.f) + " · " : ""}Gælder til ${day(o.t)}</p>
    <details><summary>Sådan er det vurderet</summary><ul class="why">${why.map((w) => `<li>${w}</li>`).join("")}</ul></details>
    <div class="actions">
      <a class="btn" href="${esc(o.url)}" target="_blank" rel="noopener">Se i avisen ↗</a>
      <button class="btn primary" data-add="${esc(o.id)}">${inList ? "✓ På listen" : "+ Føj til liste"}</button>
    </div>`;
  $("#sheet").hidden = false;
  document.body.style.overflow = "hidden";
}

function closeSheet() { $("#sheet").hidden = true; document.body.style.overflow = ""; }

// ---------- visning: hovedside ----------
function renderWhere() {
  $("#mode-near").setAttribute("aria-pressed", String(prefs.mode === "near"));
  $("#mode-route").setAttribute("aria-pressed", String(prefs.mode === "route"));
  $("#near-form").hidden = prefs.mode !== "near";
  $("#route-form").hidden = prefs.mode !== "route";
  const v = limitKm();
  $("#radius").value = String(nearestStep(v));
  $("#radius-label").textContent = prefs.mode === "route" ? `Max omvej fra ruten: ${km(v)}` : `Afstand: ${km(v)}`;
  let label = "";
  if (prefs.mode === "near" && prefs.loc) label = "📍 " + prefs.loc.label;
  if (prefs.mode === "route" && route) label = `🚲 ${prefs.from.label} → ${prefs.to.label}${route.info ? " · " + route.info : ""}`;
  $("#where-label").textContent = label;
  // Når et sted er valgt: vis kun én linje + afstand, så tilbuddene kommer højere op.
  const collapsed = hasPlace() && !editingPlace;
  $("#where-sum").hidden = !collapsed;
  $("#where-edit").hidden = collapsed;
  $("#where-label").hidden = collapsed;
  $("#privacy").hidden = collapsed;
  $("#where-sum-text").textContent = label;
}
let editingPlace = false;

const nearestStep = (v) => KM_STEPS.reduce((b, s, i) => Math.abs(s - v) < Math.abs(KM_STEPS[b] - v) ? i : b, 0);

function renderNearest() {
  const total = Object.keys(D.meta.chains).length;
  $("#chain-count").textContent = prefs.chains.length === total ? `alle ${total}` : `${prefs.chains.length} af ${total}`;
  const el = $("#nearest");
  if (!hasPlace()) { el.textContent = ""; return; }
  const all = Object.entries(near.nearest).filter(([c]) => prefs.chains.includes(c)).sort((a, b) => a[1].d - b[1].d);
  const inside = all.filter(([, s]) => s.d <= near.limit).map(([c, s]) => `${esc(D.meta.chains[c]?.name || c)} ${km(s.d)}`);
  const outside = all.length - inside.length;
  el.innerHTML = (inside.length ? (prefs.mode === "route" ? "Ved ruten: " : "Nærmeste: ") + inside.join(" · ")
    : "Ingen af de valgte kæder inden for afstanden – prøv en større afstand.") + (outside ? ` (+${outside} længere væk)` : "");
}

function render() {
  renderWhere();
  const ready = hasPlace();
  $("#filters").hidden = !ready;
  $("#offers").hidden = !ready;
  $("#status").hidden = !ready;
  if (!ready) { $("#more").hidden = true; return; }
  renderNearest();
  const items = visibleOffers();
  const what = prefs.cat === "grocery" ? "dagligvaretilbud" : "tilbud";
  $("#status").textContent = `${items.length} ${what} ${prefs.mode === "route" ? "på vejen" : "inden for " + km(prefs.radius)}.`;
  $("#offers").innerHTML = items.length ? items.slice(0, shown).map(tile).join("")
    : `<div class="empty">Ingen tilbud passer. Prøv en større afstand, en anden kategori eller flere kæder.</div>`;
  $("#more").hidden = items.length <= shown;
}

// ---------- indkøbsliste ----------
function toggleList(id) {
  const i = list.findIndex((x) => x.id === id);
  if (i >= 0) list.splice(i, 1);
  else {
    const o = D.byId.get(id);
    const ev = finalEval(o);
    const saveKr = o.b && ev.label !== "notreal" && o.b.kr > 0 ? o.b.kr : 0;
    list.push({ id, qty: 1, s: { h: o.h, d: sizeText(o), p: o.p, c: o.c, t: o.t, kr: saveKr, url: o.url, img: D.images[id] || "" } });
  }
  saveList();
}

function refreshAddButtons(id) {
  const inList = list.some((x) => x.id === id);
  document.querySelectorAll(`[data-add="${CSS.escape(id)}"]`).forEach((b) => {
    if (b.classList.contains("addbtn")) { b.classList.toggle("in", inList); b.textContent = inList ? "✓" : "+"; }
    else b.textContent = inList ? "✓ På listen" : "+ Føj til liste";
  });
}

function renderList() {
  const el = $("#list");
  if (!list.length) { el.innerHTML = `<div class="empty">Din liste er tom. Tryk + på et tilbud.</div>`; return; }
  const now = Date.now();
  const groups = {};
  for (const x of list) (groups[x.s.c] ||= []).push(x);
  let total = 0, saved = 0, html = "";
  for (const [c, items] of Object.entries(groups)) {
    const n = near.nearest[c];
    html += `<section class="group"><h2><span class="dot" style="background:${esc(D.meta?.chains[c]?.color || "#ccc")}"></span>${esc(D.meta?.chains[c]?.name || c)}
      ${n ? `<span class="muted">${esc(n.street)}, ${km(n.d)}</span>` : ""}</h2>`;
    for (const x of items) {
      const exp = ts(x.s.t) < now;
      if (!exp) { total += x.s.p * x.qty; saved += (x.s.kr || 0) * x.qty; }
      html += `<div class="item${exp ? " expired" : ""}">
        ${x.s.img ? `<img src="${esc(x.s.img)}" alt="" loading="lazy">` : `<span class="ph">🛒</span>`}
        <div><b>${esc(x.s.h)}</b><div class="muted">${kr(x.s.p)} kr${x.s.kr ? " · spar " + kr(x.s.kr) + " kr" : ""} · ${exp ? "udløbet" : "til " + day(x.s.t)}</div></div>
        <div class="qty"><button data-q="${esc(x.id)}" data-d="-1" aria-label="Færre">−</button><span>${x.qty}</span><button data-q="${esc(x.id)}" data-d="1" aria-label="Flere">+</button></div>
      </div>`;
    }
    html += `</section>`;
  }
  el.innerHTML = `<div class="totals"><div class="big">I alt ${kr(total)} kr</div>
      <div>Du sparer ca. <b>${kr(saved)} kr</b></div>
      <div class="row"><button class="btn primary" id="share">Del / kopiér liste</button><button class="btn" id="clear">Ryd liste</button></div></div>` + html;
}

function listText() {
  const groups = {};
  for (const x of list) (groups[x.s.c] ||= []).push(x);
  let t = "Indkøbsliste (Tilbudsjagt)\n";
  for (const [c, items] of Object.entries(groups)) {
    const n = near.nearest[c];
    t += `\n${D.meta?.chains[c]?.name || c}${n ? " – " + n.street + " (" + km(n.d) + ")" : ""}\n`;
    for (const x of items) t += `- ${x.qty} × ${x.s.h}: ${kr(x.s.p)} kr (til ${day(x.s.t)})\n`;
  }
  return t;
}

async function shareList() {
  const text = listText();
  try {
    if (navigator.share) { await navigator.share({ title: "Indkøbsliste", text }); return; }
    await navigator.clipboard.writeText(text);
    toast("Listen er kopieret.");
  } catch (e) { if (e.name !== "AbortError") toast("Kunne ikke dele listen."); }
}

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), 2800);
}

// ---------- adresser og ruter ----------
async function loadPostcodes() {
  if (!D.postcodes) D.postcodes = await (await fetch("data/postcodes.json", { cache: "no-cache" })).json();
  return D.postcodes;
}

/** Postnummer slås op lokalt. En adresse slås op hos OpenStreetMap (Nominatim). */
async function geocode(text) {
  const q = text.trim();
  if (/^\d{4}$/.test(q)) {
    const pc = await loadPostcodes();
    let hit = pc[q], note = "";
    if (!hit) {
      const nz = Object.keys(pc).reduce((b, z) => Math.abs(z - q) < Math.abs(b - q) ? z : b);
      hit = pc[nz]; note = ` (ca., via ${nz})`;
    }
    return { lat: hit[0], lng: hit[1], label: `${q} ${hit[2]}${note}`, q };
  }
  // 1) Nominatim (præcis på adresser)
  try {
    const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=dk&addressdetails=1&q=" + encodeURIComponent(q);
    const r = await fetch(url, { headers: { "Accept-Language": "da" } });
    const [hit] = r.ok ? await r.json() : [];
    if (hit) {
      const a = hit.address || {};
      const street = [a.road, a.house_number].filter(Boolean).join(" ");
      const city = [a.postcode, a.city || a.town || a.village || a.suburb].filter(Boolean).join(" ");
      return { lat: +hit.lat, lng: +hit.lon, label: [street, city].filter(Boolean).join(", ") || hit.display_name.split(",").slice(0, 2).join(","), q };
    }
  } catch { /* prøv Photon */ }
  // 2) Photon (også OpenStreetMap, bedre til stednavne og stavefejl). Kun Danmark.
  const r2 = await fetch("https://photon.komoot.io/api/?limit=1&bbox=8.0,54.5,15.3,57.8&q=" + encodeURIComponent(q));
  const f = r2.ok ? (await r2.json()).features?.[0] : null;
  if (!f) throw new Error(`Kunne ikke finde "${q}". Prøv fx "Vestergade 5, 8000" eller kun postnummer.`);
  const p = f.properties || {};
  const street = p.street ? [p.street, p.housenumber].filter(Boolean).join(" ") : p.name;
  const label = [street, [p.postcode, p.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], label: label || q, q };
}

/** Rute via FOSSGIS' gratis OSRM-servere. Virker den ikke, bruges en lige linje. */
async function findRoute(a, b, travel) {
  const prof = { bike: "routed-bike", car: "routed-car", foot: "routed-foot" }[travel] || "routed-bike";
  try {
    const r = await fetch(`https://routing.openstreetmap.de/${prof}/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson`);
    const j = await r.json();
    const rt = j.routes?.[0];
    if (!rt) throw new Error("ingen rute");
    let pts = rt.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    const stepN = Math.ceil(pts.length / 400);             // færre punkter = hurtigere
    if (stepN > 1) pts = pts.filter((_, i) => i % stepN === 0 || i === pts.length - 1);
    pts.info = `${km(rt.distance / 1000)}, ca. ${Math.round(rt.duration / 60)} min`;
    return pts;
  } catch {
    const pts = [[a.lat, a.lng], [b.lat, b.lng]];
    pts.info = "lige linje (rute ikke fundet)";
    return pts;
  }
}

async function setPlace(text) {
  try {
    $("#where-label").textContent = "Finder adressen …";
    prefs.loc = await geocode(text);
    prefs.addr = text; savePrefs();
    afterPlace();
  } catch (e) { $("#where-label").textContent = ""; toast(e.message); }
}

async function setRoute() {
  const f = $("#from").value.trim(), t = $("#to").value.trim();
  if (!f || !t) { toast("Skriv både fra og til."); return; }
  try {
    $("#where-label").textContent = "Finder ruten …";
    prefs.from = await geocode(f);
    await new Promise((r) => setTimeout(r, 1100));        // OpenStreetMap: højst 1 opslag pr. sekund
    prefs.to = await geocode(t);
    prefs.travel = $("#travel").value;
    route = await findRoute(prefs.from, prefs.to, prefs.travel);
    savePrefs(); afterPlace();
  } catch (e) { $("#where-label").textContent = ""; toast(e.message); }
}

function useGps() {
  if (!navigator.geolocation) { toast("Din browser kan ikke give placering. Skriv adresse eller postnummer."); return; }
  $("#where-label").textContent = "Finder placering …";
  navigator.geolocation.getCurrentPosition(
    (p) => { prefs.mode = "near"; prefs.loc = { lat: p.coords.latitude, lng: p.coords.longitude, label: "din placering" }; savePrefs(); afterPlace(); },
    () => { $("#where-label").textContent = ""; toast("Ingen adgang til placering. Skriv adresse eller postnummer i stedet."); },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
}

function afterPlace() { editingPlace = false; computeNear(); shown = PAGE; render(); }

// ---------- opsætning ----------
function setupControls() {
  const chains = Object.entries(D.meta.chains);
  if (!prefs.chains) prefs.chains = chains.map(([k]) => k);
  $("#chains").innerHTML = chains.map(([k, c]) =>
    `<button class="chip" data-chain="${esc(k)}" aria-pressed="${prefs.chains.includes(k)}"><span class="dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</button>`).join("");
  $("#cats").innerHTML = CAT_CHIPS.map(([k, l]) => `<button class="chip" data-cat="${esc(k)}" aria-pressed="${prefs.cat === k}">${esc(l)}</button>`).join("");
  $("#only-good").checked = prefs.onlyGood; $("#sort").value = prefs.sort;
  $("#addr").value = prefs.addr || "";
  $("#from").value = prefs.from?.q || ""; $("#to").value = prefs.to?.q || ""; $("#travel").value = prefs.travel;

  const upd = new Date(D.meta.updated);
  $("#updated").textContent = `Opdateret ${upd.toLocaleString("da-DK", { dateStyle: "long", timeStyle: "short" })} · prishistorik: ${D.meta.history_weeks} uge(r)`;

  const rerender = () => { shown = PAGE; savePrefs(); render(); };
  $("#mode-near").addEventListener("click", () => { prefs.mode = "near"; afterPlace(); savePrefs(); });
  $("#mode-route").addEventListener("click", async () => {
    prefs.mode = "route"; savePrefs();
    if (!route && prefs.from && prefs.to) route = await findRoute(prefs.from, prefs.to, prefs.travel);
    afterPlace();
  });
  $("#near-form").addEventListener("submit", (e) => { e.preventDefault(); const v = $("#addr").value.trim(); if (v) setPlace(v); });
  $("#route-form").addEventListener("submit", (e) => { e.preventDefault(); setRoute(); });
  $("#btn-gps").addEventListener("click", useGps);
  $("#where-change").addEventListener("click", () => { editingPlace = true; renderWhere(); $(prefs.mode === "route" ? "#from" : "#addr").focus(); });
  $("#radius").addEventListener("input", (e) => {
    const v = KM_STEPS[+e.target.value];
    if (prefs.mode === "route") prefs.detour = v; else prefs.radius = v;
    $("#radius-label").textContent = prefs.mode === "route" ? `Max omvej fra ruten: ${km(v)}` : `Afstand: ${km(v)}`;
  });
  $("#radius").addEventListener("change", () => { savePrefs(); afterPlace(); });
  $("#q").addEventListener("input", () => { shown = PAGE; render(); });
  $("#sort").addEventListener("change", (e) => { prefs.sort = e.target.value; rerender(); });
  $("#only-good").addEventListener("change", (e) => { prefs.onlyGood = e.target.checked; rerender(); });
  $("#cats").addEventListener("click", (e) => {
    const b = e.target.closest("[data-cat]"); if (!b) return;
    prefs.cat = b.dataset.cat;
    document.querySelectorAll("#cats .chip").forEach((c) => c.setAttribute("aria-pressed", String(c === b)));
    rerender();
  });
  $("#chains").addEventListener("click", (e) => {
    const b = e.target.closest("[data-chain]"); if (!b) return;
    const k = b.dataset.chain, on = prefs.chains.includes(k);
    prefs.chains = on ? prefs.chains.filter((x) => x !== k) : [...prefs.chains, k];
    b.setAttribute("aria-pressed", String(!on)); rerender();
  });
  $("#more").addEventListener("click", () => { shown += PAGE; render(); });

  // Klik på et kort: + føjer til liste, ellers åbnes detaljer.
  document.addEventListener("click", (e) => {
    const add = e.target.closest("[data-add]");
    if (add) { e.stopPropagation(); toggleList(add.dataset.add); refreshAddButtons(add.dataset.add); return; }
    const open = e.target.closest("[data-open]");
    if (open) { openSheet(open.dataset.open); return; }
    if (e.target.closest("[data-close]")) closeSheet();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });

  $("#list").addEventListener("click", (e) => {
    const q = e.target.closest("[data-q]");
    if (q) {
      const x = list.find((i) => i.id === q.dataset.q);
      x.qty += +q.dataset.d;
      if (x.qty <= 0) list = list.filter((i) => i !== x);
      saveList(); renderList(); return;
    }
    if (e.target.id === "share") shareList();
    if (e.target.id === "clear" && confirm("Ryd hele listen?")) { list = []; saveList(); renderList(); }
  });
  // Menu i højre side og skift mellem sider
  const drawer = (open) => { $("#drawer").hidden = !open; $("#menu-btn").setAttribute("aria-expanded", String(open)); };
  $("#menu-btn").addEventListener("click", () => drawer(true));
  $("#drawer").addEventListener("click", (e) => {
    const v = e.target.closest("[data-view]");
    if (v) { drawer(false); showView(v.dataset.view); return; }
    if (e.target.closest("[data-drawer-close]")) drawer(false);
  });
  $("#tab-list").addEventListener("click", () => showView("list"));
  $("#home").addEventListener("click", () => showView("offers"));
  document.addEventListener("click", (e) => { const g = e.target.closest("[data-goto]"); if (g) showView(g.dataset.goto); });
}

/** Andre filer (meals.js, personal.js) tilføjer deres egne sider her. */
const VIEWS = {
  offers: { render: () => render() },
  list: { render: () => renderList() },
};
let currentView = "offers";
function showView(name) {
  if (!VIEWS[name]) name = "offers";
  currentView = name;
  for (const v of ["offers", "list", "meals", "tips", "receipts", "trends", "about"]) {
    const el = document.getElementById("view-" + v);
    if (el) el.hidden = v !== name;
  }
  document.querySelectorAll("#drawer [data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  VIEWS[name].render();
  window.scrollTo(0, 0);
}

async function init() {
  saveList();
  try {
    const [meta, offers, catalogs, stores] = await Promise.all(
      ["meta", "offers", "catalogs", "stores"].map((f) => fetch(`data/${f}.json`, { cache: "no-cache" }).then((r) => r.json())));
    D.meta = meta;
    for (const c of catalogs) D.catalogs.set(c.id, c);
    D.offers = offers.map((o) => unpack(o, offers));
    for (const o of D.offers) D.byId.set(o.id, o);
    D.stores = stores.map(([id, chain, name, street, zip, city, lat, lng]) => ({ id, chain, name, street, zip, city, lat, lng }));
  } catch (e) {
    $("#status").hidden = false;
    $("#status").textContent = "Kunne ikke hente tilbud. Prøv at genindlæse siden.";
    return;
  }
  setupControls();
  if (prefs.mode === "route" && prefs.from && prefs.to) route = await findRoute(prefs.from, prefs.to, prefs.travel);
  if (prefs.mode === "near" && !prefs.loc && prefs.addr) { await setPlace(prefs.addr); }
  else afterPlace();
  // Billeder hentes bagefter, så tilbuddene vises hurtigt.
  fetch("data/images.json", { cache: "no-cache" }).then((r) => r.ok ? r.json() : {}).then((imgs) => {
    const p = imgs._p || ""; delete imgs._p;
    for (const k in imgs) if (!/^https?:/.test(imgs[k])) imgs[k] = p + imgs[k];
    D.images = imgs; if (hasPlace() && currentView === "offers") render();
  }).catch(() => {});
}

document.addEventListener("DOMContentLoaded", init);
// Installerbar app: service worker (kun på https eller localhost)
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}   // efter meals.js og personal.js er indlæst

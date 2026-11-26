/* Personlige funktioner – et lukket system pr. person.
   * Kvitteringer læses på telefonen (Tesseract.js). Billedet sendes ingen steder hen.
   * Alt gemmes i telefonens browser (localStorage). Ingen server, ingen konto, ingen AI.
   * "Læring" er regler og statistik: hvor tit du køber en vare, hvad du plejer at betale,
     og om den er billigere end normalt lige nu. */
"use strict";

const RKEY = "tj_receipts";
const receipts = () => JSON.parse(localStorage.getItem(RKEY) || "[]");
const saveReceipts = (r) => localStorage.setItem(RKEY, JSON.stringify(r));
let draft = null;            // kvittering, der er ved at blive gennemset

// ---------- tekst -> varer ----------
const CHAIN_WORDS = [
  ["netto", /netto/i], ["foetex", /f[øo]tex/i], ["bilka", /bilka/i], ["rema", /rema\s*1000/i], ["lidl", /lidl/i],
  ["coop365", /coop\s*365|365\s*discount/i], ["kvickly", /kvickly/i], ["superbrugsen", /superbrugsen/i],
  ["brugsen", /brugsen/i], ["meny", /meny/i], ["spar", /\bspar\b/i], ["lovbjerg", /l[øo]vbjerg/i],
  ["minkobmand", /min\s*k[øo]bmand/i], ["abc", /abc\s*lavpris/i],
];
const SKIP = /\b(total|i alt|at betale|betalt|moms|kontant|byttepenge|retur|dankort|visa|mastercard|mobilepay|kort|bon|kasse|ekspedient|cvr|tlf|telefon|åbningstid|tak for|subtotal|saldo|point|medlem|bonus|kvittering|terminal|ref\.?|aut\.?)\b/i;
const PRICE_END = /^(.*?[A-Za-zÆØÅæøå].*?)\s+(-?\d{1,4}[.,]\d{2})\s*[A-Z*]{0,2}$/;
const QTY = /(\d+)\s*[xX*]\s*(\d{1,4}[.,]\d{2})/;

function parseReceipt(text) {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  let chain = "";
  for (const [k, rx] of CHAIN_WORDS) if (rx.test(text)) { chain = k; break; }
  let date = new Date().toISOString().slice(0, 10);
  const dm = text.match(/(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2,4})/);
  if (dm) {
    const y = dm[3].length === 2 ? "20" + dm[3] : dm[3];
    const d = `${y}-${dm[2].padStart(2, "0")}-${dm[1].padStart(2, "0")}`;
    if (!isNaN(Date.parse(d))) date = d;
  }
  const items = [];
  for (const line of lines) {
    if (SKIP.test(line)) continue;
    if (/^\d+\s*[xX*]\s*\d/.test(line)) {                // "2 x 12,95": antal for varen ovenover
      const q = line.match(QTY);
      if (q && items.length) items[items.length - 1].q = +q[1];
      continue;
    }
    const m = line.match(PRICE_END);
    if (!m) {
      const q = line.match(QTY);                       // "2 x 12,95" på linjen under varen
      if (q && items.length) items[items.length - 1].q = +q[1];
      continue;
    }
    const name = m[1].replace(QTY, "").replace(/[^\wÆØÅæøåé%.,\- ]/g, "").trim();
    const price = parseFloat(m[2].replace(",", "."));
    if (!name || Math.abs(price) > 2000) continue;
    if (price < 0 || /rabat|tilbud|spar/i.test(name)) {   // rabat trækkes fra varen ovenover
      if (items.length) items[items.length - 1].p = Math.round((items[items.length - 1].p + Math.min(price, -Math.abs(price))) * 100) / 100;
      continue;
    }
    const q = line.match(QTY);
    items.push({ n: name, p: price, q: q ? +q[1] : 1 });
  }
  return { id: "r" + Date.now(), date, chain, items };
}

// ---------- læsning af billede (på telefonen) ----------
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve();
  return new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
    s.onload = ok; s.onerror = () => fail(new Error("Kunne ikke hente tekstlæseren. Tjek din internetforbindelse."));
    document.head.appendChild(s);
  });
}

async function readImage(file) {
  const bar = $("#ocr-bar"), msg = $("#ocr-msg");
  msg.textContent = "Henter tekstlæser (kun første gang, ca. 5 MB) …";
  await loadTesseract();
  const res = await Tesseract.recognize(file, "dan", {
    logger: (m) => {
      if (m.status === "recognizing text") { bar.style.width = Math.round(m.progress * 100) + "%"; msg.textContent = "Læser kvitteringen …"; }
      else if (m.status) msg.textContent = m.status.includes("load") ? "Henter dansk sprogpakke …" : "Forbereder …";
    },
  });
  bar.style.width = "100%";
  return res.data.text;
}

// ---------- regelbaseret læring ----------
const STOPW = new Set("og eller med i pr stk g kg l ml cl ltr gr x dk øko økologisk økologiske ps pk bk the".split(" "));
function keyTokens(name) {
  return (name || "").toLowerCase().replace(/[0-9%.,]+/g, " ").split(/[^a-zæøåé]+/).filter((t) => t.length > 2 && !STOPW.has(t));
}
function productKey(name) { return keyTokens(name).slice(0, 2).join(" "); }

/** Samler kvitteringerne til "dine varer": antal køb, pris du plejer at betale, interval mellem køb. */
function profile() {
  const prods = {};
  for (const r of receipts()) {
    for (const it of r.items) {
      const k = productKey(it.n);
      if (!k) continue;
      const p = (prods[k] ||= { k, n: it.n, buys: [], tokens: keyTokens(it.n) });
      p.buys.push({ date: r.date, p: it.p / Math.max(1, it.q || 1), chain: r.chain });
    }
  }
  const day = 864e5, now = Date.now();
  return Object.values(prods).map((p) => {
    p.buys.sort((a, b) => a.date.localeCompare(b.date));
    const prices = p.buys.map((b) => b.p);
    p.count = p.buys.length;
    p.avg = prices.reduce((a, b) => a + b, 0) / prices.length;
    p.min = Math.min(...prices);
    p.last = p.buys[p.buys.length - 1].date;
    p.since = Math.round((now - Date.parse(p.last)) / day);
    const dates = [...new Set(p.buys.map((b) => b.date))].map(Date.parse);
    p.interval = dates.length >= 2 ? Math.round((dates[dates.length - 1] - dates[0]) / day / (dates.length - 1)) : null;
    return p;
  }).sort((a, b) => b.count - a.count);
}

let favCache = null;
function favorites() {
  if (!favCache) favCache = profile().filter((p) => p.count >= 2 || p.interval);
  return favCache;
}
/** Bruges af madplanen: ord fra de varer, du køber tit. */
function favoriteKeys() { return favorites().map((p) => p.n.toLowerCase()); }

/** Bruges af forsiden: er dette tilbud noget, du plejer at købe? */
function favMatch(o) {
  const favs = favorites();
  if (!favs.length) return null;
  const h = (o.h || "").toLowerCase();
  for (const p of favs) {
    const hit = p.tokens.filter((t) => h.includes(t)).length;
    if (p.tokens.length && hit / p.tokens.length >= 0.6) return p;
  }
  return null;
}

function offersFor(p) {
  const now = Date.now(), res = [];
  for (const o of D.offers) {
    if (ts(o.t) < now || (hasPlace() && !catalogNearby(o.k))) continue;
    const h = o.h.toLowerCase();
    const hit = p.tokens.filter((t) => h.includes(t)).length;
    if (p.tokens.length && hit / p.tokens.length >= 0.6) res.push(o);
  }
  return res.sort((a, b) => a.p - b.p);
}

function tipsFor(profileList) {
  const tips = [];
  for (const p of profileList) {
    const offers = offersFor(p);
    const best = offers[0];
    const due = p.interval && p.since >= p.interval * 0.8;
    if (best && best.p < p.avg * 0.9) {
      const save = p.avg - best.p;
      tips.push({ prio: due ? 0 : 1, ic: due ? "⭐" : "🏷️", o: best,
        t: `${due ? "<b>Godt tidspunkt:</b> " : ""}<b>${esc(p.n)}</b> er på tilbud hos ${esc(D.meta.chains[best.c]?.name)} til <b>${kr(best.p)} kr</b>. Du plejer at betale ${kr(p.avg)} kr – spar ca. ${kr(save)} kr (${Math.round(save / p.avg * 100)} %).`
          + (due ? ` Du køber den ca. hver ${p.interval}. dag, og det er ${p.since} dage siden sidst.` : "") });
    } else if (due) {
      tips.push({ prio: 2, ic: "⏰", o: best || null,
        t: `<b>${esc(p.n)}</b>: du køber den ca. hver ${p.interval}. dag. Det er ${p.since} dage siden sidst.`
          + (best ? ` Billigste tilbud nær dig: ${kr(best.p)} kr hos ${esc(D.meta.chains[best.c]?.name)}.` : " Ingen tilbud på den lige nu – vent evt. en uge.") });
    }
  }
  return tips.sort((a, b) => a.prio - b.prio);
}

// ---------- side: Mine kvitteringer ----------
function renderReceipts() {
  const el = $("#receipts");
  const rs = receipts();
  el.innerHTML = `
    <h2 class="page-h">📷 Mine kvitteringer</h2>
    <p class="lead">Tag et billede af kvitteringen. Teksten læses <b>på din telefon</b> – billedet sendes ingen steder hen.
      Appen lærer, hvad du køber, hvor tit og til hvilken pris.</p>
    <label class="drop">
      <input type="file" id="r-file" accept="image/*" capture="environment">
      <div style="font-size:2rem">📷</div><b>Tag billede eller vælg fil</b>
      <div class="muted">Læg kvitteringen fladt, i godt lys.</div>
      <div class="progress"><div id="ocr-bar"></div></div><div class="muted" id="ocr-msg"></div>
    </label>
    <details class="card2" style="margin-top:10px"><summary>Har du kvitteringen som tekst (fx fra en app)? Indsæt den her</summary>
      <textarea class="paste" id="r-text" placeholder="Indsæt kvitteringens tekst …"></textarea>
      <div class="btnrow"><button class="btn primary small" id="r-parse">Læs tekst</button></div>
    </details>
    <div id="r-draft"></div>
    <h2 class="page-h">Gemte kvitteringer (${rs.length})</h2>
    ${rs.length ? rs.slice().reverse().map((r) => `<div class="card2">
        <b>${esc(D.meta.chains[r.chain]?.name || "Ukendt butik")}</b> · ${esc(r.date)} · ${r.items.length} varer ·
        ${kr(r.items.reduce((s, i) => s + i.p, 0))} kr
        <div class="btnrow"><button class="btn small" data-r-del="${esc(r.id)}">Slet</button></div></div>`).join("")
      : `<p class="lead">Ingen endnu. Start med din næste indkøbstur.</p>`}`;
  renderDraft();
}

function renderDraft() {
  const el = $("#r-draft");
  if (!el) return;
  if (!draft) { el.innerHTML = ""; return; }
  const chains = Object.entries(D.meta.chains);
  el.innerHTML = `<div class="card2">
    <h3>Tjek varerne</h3>
    <p class="muted">Ret navne og priser, hvis læsningen tog fejl. Slet linjer, der ikke er varer.</p>
    <div class="row" style="justify-content:flex-start">
      <select id="d-chain"><option value="">Butik?</option>${chains.map(([k, c]) => `<option value="${k}" ${draft.chain === k ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
      <input type="date" id="d-date" value="${esc(draft.date)}">
    </div>
    <table class="rtable"><tbody>
      ${draft.items.map((it, i) => `<tr>
        <td><input data-d-n="${i}" value="${esc(it.n)}"></td>
        <td class="num"><input data-d-p="${i}" value="${String(it.p).replace(".", ",")}" inputmode="decimal"></td>
        <td class="del"><button class="btn small" data-d-del="${i}" aria-label="Slet linje">✕</button></td></tr>`).join("")}
    </tbody></table>
    <div class="btnrow">
      <button class="btn small" id="d-add">+ Tilføj vare</button>
      <button class="btn primary" id="d-save">Gem kvittering (${draft.items.length} varer)</button>
      <button class="btn small" id="d-cancel">Annullér</button>
    </div></div>`;
}

function syncDraft() {
  if (!draft) return;
  document.querySelectorAll("[data-d-n]").forEach((i) => { draft.items[+i.dataset.dN].n = i.value.trim(); });
  document.querySelectorAll("[data-d-p]").forEach((i) => { draft.items[+i.dataset.dP].p = parseFloat(i.value.replace(",", ".")) || 0; });
  draft.chain = $("#d-chain")?.value || draft.chain;
  draft.date = $("#d-date")?.value || draft.date;
}

document.addEventListener("change", async (e) => {
  if (e.target.id !== "r-file" || !e.target.files[0]) return;
  try {
    const text = await readImage(e.target.files[0]);
    draft = parseReceipt(text);
    $("#ocr-msg").textContent = draft.items.length ? `Fandt ${draft.items.length} varer.` : "Fandt ingen varer – prøv et skarpere billede, eller indsæt teksten.";
    renderDraft();
  } catch (err) { $("#ocr-msg").textContent = err.message; }
});

document.addEventListener("click", (e) => {
  const t = e.target;
  if (t.id === "r-parse") { draft = parseReceipt($("#r-text").value); renderDraft(); if (!draft.items.length) toast("Fandt ingen varer i teksten."); return; }
  if (t.dataset?.dDel !== undefined) { syncDraft(); draft.items.splice(+t.dataset.dDel, 1); renderDraft(); return; }
  if (t.id === "d-add") { syncDraft(); draft.items.push({ n: "", p: 0, q: 1 }); renderDraft(); return; }
  if (t.id === "d-cancel") { draft = null; renderDraft(); return; }
  if (t.id === "d-save") {
    syncDraft();
    draft.items = draft.items.filter((i) => i.n && i.p > 0);
    const rs = receipts(); rs.push(draft); saveReceipts(rs);
    favCache = null; draft = null; toast("Kvitteringen er gemt på din telefon.");
    renderReceipts(); return;
  }
  if (t.dataset?.rDel) {
    if (!confirm("Slet kvitteringen?")) return;
    saveReceipts(receipts().filter((r) => r.id !== t.dataset.rDel)); favCache = null; renderReceipts();
  }
});

// ---------- side: Mine varer & tips ----------
function renderTips() {
  const el = $("#tips");
  const prof = profile();
  if (!prof.length) {
    el.innerHTML = `<h2 class="page-h">⭐ Mine varer &amp; tips</h2>
      <div class="card2"><p>Appen har ikke lært dine vaner endnu.</p>
      <p class="muted">Gem et par kvitteringer, så finder appen de varer, du køber tit, og siger til, når de er billige.</p>
      <button class="btn primary" data-goto="receipts">📷 Tilføj kvittering</button></div>`;
    return;
  }
  const tips = hasPlace() ? tipsFor(prof) : [];
  el.innerHTML = `<h2 class="page-h">⭐ Mine varer &amp; tips</h2>
    <p class="lead">Regler ud fra ${receipts().length} kvittering(er): hvad du køber, hvor tit og hvad du plejer at betale.</p>
    ${!hasPlace() ? `<div class="card2">Vælg et sted på forsiden for at få tips om tilbud nær dig.</div>` : ""}
    ${tips.length ? tips.map((tp) => `<div class="card2 tip"><span class="ic">${tp.ic}</span><div>${tp.t}
        ${tp.o ? `<div class="btnrow"><button class="btn small" data-open="${esc(tp.o.id)}">Se tilbud</button><button class="btn small primary" data-add="${esc(tp.o.id)}">+ Liste</button></div>` : ""}</div></div>`).join("")
      : hasPlace() ? `<div class="card2">Ingen af dine faste varer er på tilbud lige nu.</div>` : ""}
    <h2 class="page-h">Dine varer</h2>
    <div class="card2"><table class="rtable"><tbody>
      <tr><td><b>Vare</b></td><td><b>Købt</b></td><td><b>Plejer</b></td><td><b>Hver</b></td></tr>
      ${prof.slice(0, 60).map((p) => `<tr><td>${esc(p.n)}</td><td>${p.count}×</td><td>${kr(p.avg)}</td><td>${p.interval ? p.interval + ". dag" : "–"}</td></tr>`).join("")}
    </tbody></table></div>`;
}

// ---------- side: Pristrends ----------
let TR = null;
function spark(series, color, max) {
  const pts = series.map((v, i) => v == null ? null : [i, v]).filter(Boolean);
  if (!pts.length) return "";
  const n = Math.max(1, series.length - 1);
  const xy = pts.map(([i, v]) => `${(i / n) * 116 + 2},${46 - (v / max) * 42}`);
  if (pts.length === 1) { const [x, y] = xy[0].split(","); return `<circle cx="${x}" cy="${y}" r="3" fill="${color}"/>`; }
  return `<polyline fill="none" stroke="${color}" stroke-width="2" points="${xy.join(" ")}"/>`;
}

async function renderTrends() {
  const el = $("#trends");
  if (!TR) {
    try { TR = await (await fetch("data/trends.json", { cache: "no-cache" })).json(); }
    catch { el.innerHTML = `<p class="lead">Kunne ikke hente pristrends.</p>`; return; }
  }
  const W = TR.weeks.length;
  const items = Object.entries(TR.items).map(([name, it]) => {
    const lastO = it.o[W - 1], lastR = it.r[W - 1];
    const disc = lastO && lastR ? 1 - lastO[0] / lastR : null;
    return { name, it, lastO, lastR, disc };
  });
  // Størst besparelse først, derefter tilbud uden normalpris, til sidst varer uden tilbud.
  items.sort((a, b) => (b.disc ?? (b.lastO ? -0.5 : -1)) - (a.disc ?? (a.lastO ? -0.5 : -1)));

  const rows = items.map(({ name, it, lastO, lastR, disc }) => {
    const u = it.u;
    let chip = `<span class="tag">ikke på tilbud</span>`;
    if (lastO && disc != null && disc >= 0.05) chip = `<span class="tag offer">−${Math.round(disc * 100)} %</span>`;
    else if (lastO && disc != null) chip = `<span class="tag">ikke billigere</span>`;
    else if (lastO) chip = `<span class="tag offer">på tilbud</span>`;
    const where = lastO ? `Tilbud: <b>${kr(lastO[0])} kr/${u}</b> hos ${esc(D.meta.chains[lastO[1]]?.name || "")}${lastO[2] ? ` <span class="muted">(${esc(lastO[2])})</span>` : ""}` : "Ikke på tilbud i denne uge";
    let visual;
    if (W < 2) {
      // Kun én uge: sammenlign tilbud og normalpris med to søjler.
      const max = Math.max(lastO?.[0] || 0, lastR || 0) || 1;
      const bar = (v, cls, label) => v ? `<div class="cmpbar"><span class="bl">${label}</span><span class="bt"><i class="${cls}" style="width:${Math.max(4, v / max * 100)}%"></i></span><span class="bv">${kr(v)}</span></div>` : "";
      visual = bar(lastO?.[0], "g", "Tilbud") + bar(lastR, "n", "Normalt");
    } else {
      const offers = it.o.map((x) => x && x[0]);
      const vals = [...offers, ...it.r].filter((v) => v != null);
      const max = Math.max(...vals) * 1.1 || 1;
      visual = `<svg class="spark" viewBox="0 0 120 48" preserveAspectRatio="none">${spark(it.r, "#9ca3af", max)}${spark(offers, "#16a34a", max)}</svg>`;
    }
    return `<div class="trend-row"><div class="tr-head"><b>${esc(name)}</b>${chip}</div>
      <div class="muted">${where}${lastR ? ` · normalt ${kr(lastR)} kr/${u} hos Rema 1000` : ""}</div>${visual}</div>`;
  });
  // Dine egne priser fra kvitteringer
  const prof = profile().filter((p) => p.count >= 2).slice(0, 20);
  el.innerHTML = `<h2 class="page-h">📈 Pristrends</h2>
    <p class="lead">Den laveste tilbudspris pr. kg, liter eller stk for ${items.length} basisvarer, sammenlignet med normalprisen hos Rema 1000.
      ${W < 2 ? `<b>Der er kun data fra uge ${esc(TR.weeks[0].split("-W")[1])} endnu.</b> Derfor vises denne uges pris som søjler. Når der er flere uger, bliver det til kurver, og efter nogle måneder kan du se, hvornår på året varerne er billigst.`
        : `Data siden uge ${esc(TR.weeks[0].split("-W")[1])} (${W} uger).`}</p>
    ${W >= 2 ? `<p class="legend"><i style="background:#16a34a"></i>laveste tilbud <i style="background:#9ca3af"></i>normalpris (Rema 1000)</p>` : ""}
    <div class="card2 trends">${rows.join("")}</div>
    <h2 class="page-h">Dine egne priser</h2>
    ${prof.length ? `<div class="card2"><table class="rtable"><tbody>${prof.map((p) => `<tr><td>${esc(p.n)}</td><td>${p.buys.map((b) => kr(b.p)).join(" → ")} kr</td></tr>`).join("")}</tbody></table></div>`
      : `<p class="lead">Gem kvitteringer, så kan du se, hvordan priserne på dine egne varer udvikler sig.</p>`}`;
}

// ---------- side: Mine data & privatliv ----------
function renderAbout() {
  const keys = Object.keys(localStorage).filter((k) => k.startsWith("tj_"));
  const size = keys.reduce((s, k) => s + (localStorage.getItem(k) || "").length, 0);
  $("#about").innerHTML = `<h2 class="page-h">🔒 Mine data &amp; privatliv</h2>
    <div class="card2"><p><b>Alt personligt bliver på denne telefon.</b> Kvitteringer, indkøbsliste, madplan-valg, postnummer og adresse
      gemmes kun i din browser. Der er ingen konto og ingen server, der samler data. Dine venner kan ikke se dine data, og du kan ikke se deres.</p>
      <p class="muted">Ud af telefonen går kun: en adresse eller rute, du selv søger på (til OpenStreetMap), og hentning af billeder fra eTilbudsavis.
      Kvitteringsbilleder læses på telefonen.</p>
      <p class="muted">Gemt nu: ${receipts().length} kvittering(er), ${list.length} vare(r) på listen, ca. ${Math.round(size / 1024)} KB.</p></div>
    <div class="card2"><h3>Backup</h3><p class="muted">Data forsvinder, hvis du rydder browseren eller skifter telefon. Gem en backup-fil.</p>
      <div class="btnrow"><button class="btn primary small" id="bk-save">Gem backup</button>
      <label class="btn small">Hent backup<input type="file" id="bk-load" accept="application/json" hidden></label>
      <button class="btn small" id="bk-wipe">Slet alle mine data</button></div></div>`;
}

document.addEventListener("click", (e) => {
  if (e.target.id === "bk-save") {
    const data = {};
    for (const k of Object.keys(localStorage)) if (k.startsWith("tj_")) data[k] = localStorage.getItem(k);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
    a.download = `tilbudsjagt-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  }
  if (e.target.id === "bk-wipe" && confirm("Slet alle dine data på denne telefon? Det kan ikke fortrydes.")) {
    for (const k of Object.keys(localStorage)) if (k.startsWith("tj_")) localStorage.removeItem(k);
    location.reload();
  }
});
document.addEventListener("change", async (e) => {
  if (e.target.id !== "bk-load" || !e.target.files[0]) return;
  try {
    const data = JSON.parse(await e.target.files[0].text());
    for (const [k, v] of Object.entries(data)) if (k.startsWith("tj_")) localStorage.setItem(k, v);
    toast("Backup indlæst."); setTimeout(() => location.reload(), 800);
  } catch { toast("Filen kunne ikke læses."); }
});

VIEWS.receipts = { render: renderReceipts };
VIEWS.tips = { render: renderTips };
VIEWS.trends = { render: renderTrends };
VIEWS.about = { render: renderAbout };

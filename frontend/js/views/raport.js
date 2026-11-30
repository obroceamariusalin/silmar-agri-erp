// Raportul sezonului și comparația cu alt an agricol (tipăribil / salvabil ca PDF din browser).
import { api } from "../api.js";
import { fmtData, fmtHa, fmtInt, fmtKg, fmtLei, fmtPct, fmtPret } from "../format.js";
import { aniDisponibili, intervalAnAgricol, store } from "../store.js";
import { badgeCereala, eroare, html, icon, render } from "../ui.js";
import { PRODUSE } from "./magazie.js";

export const titlu = "Raport și comparație";
export const sub = () => `Sezonul ${store.an} comparat cu alt an agricol`;

let root, anComparat = null;

export function mount(el) {
  root = el;
  anComparat = store.an - 1;
  incarca();
}

export function update() {
  if (root) { anComparat = store.an - 1; incarca(); }
}

async function incarca() {
  render(root, html`<div class="skeleton" style="height:140px"></div><div class="skeleton" style="height:320px;margin-top:18px"></div>`);
  try {
    const c = await api.get(`/api/statistici/comparatie?a=${anComparat}&b=${store.an}`);
    deseneaza(c);
  } catch (err) { eroare(err, "Raportul nu a putut fi încărcat"); }
}

const kpi = (ic, label, value, foot = "") => html`<div class="card kpi">
  <div class="kpi-label"><span class="kpi-icon">${icon(ic)}</span>${label}</div>
  <div class="kpi-value">${value}</div><div class="kpi-foot">${foot}</div></div>`;

function delta(a, b, fmt = fmtInt, invers = false) {
  const d = b - a;
  if (Math.abs(d) < 0.005) return html`<span class="muted">—</span>`;
  const bine = invers === null ? null : invers ? d < 0 : d > 0;   // null = indicator neutru
  return html`<span class="badge ${bine === null ? "" : bine ? "badge-ok" : "badge-danger"}">${icon(d > 0 ? "arrow-up" : "arrow-down")}${d > 0 ? "+" : "−"}${fmt(Math.abs(d))}</span>`;
}

function intervalText(an) {
  const [s, e] = intervalAnAgricol(an);
  const sf = new Date(`${e}T00:00:00`); sf.setDate(sf.getDate() - 1);
  return `${fmtData(s)} – ${fmtData(sf.toISOString().slice(0, 10))}`;
}

/** Bare pereche (an comparat vs an curent) pentru câteva mărimi; aceeași scară pe fiecare rând. */
function barePereche(randuri, anA, anB) {
  return html`
    <div class="row small" style="gap:16px;margin-bottom:12px">
      <span class="row" style="gap:6px"><span style="width:12px;height:12px;border-radius:3px;background:var(--border-strong)"></span>${anA}</span>
      <span class="row" style="gap:6px"><span style="width:12px;height:12px;border-radius:3px;background:var(--brand-500)"></span>${anB}</span>
    </div>
    <div class="stack" style="gap:14px">${randuri.map(([eticheta, a, b, fmt]) => {
      const max = Math.max(a, b, 1);
      return html`<div>
        <div class="row small" style="justify-content:space-between;margin-bottom:4px"><span class="strong">${eticheta}</span><span>${delta(a, b, fmt)}</span></div>
        <div class="stack" style="gap:3px">
          <div class="row" style="gap:8px;flex-wrap:nowrap" title="${anA}: ${fmt(a)}"><div style="flex:1;min-width:0"><div style="height:9px;border-radius:0 4px 4px 0;background:var(--border-strong);width:${(a / max) * 100}%;min-width:2px"></div></div><span class="num small muted" style="width:110px;text-align:right">${fmt(a)}</span></div>
          <div class="row" style="gap:8px;flex-wrap:nowrap" title="${anB}: ${fmt(b)}"><div style="flex:1;min-width:0"><div style="height:9px;border-radius:0 4px 4px 0;background:var(--brand-500);width:${(b / max) * 100}%;min-width:2px"></div></div><span class="num small strong" style="width:110px;text-align:right">${fmt(b)}</span></div>
        </div></div>`;
    })}</div>`;
}

function deseneaza(c) {
  const { a, b } = c;
  const pB = b.plati, pA = a.plati;
  const pctB = pB.datorat_kg ? pB.platit_kg / pB.datorat_kg : 0;
  const totPref = b.preferinte.grau + b.preferinte.porumb + b.preferinte.bani || 1;
  const ani = aniDisponibili().filter((x) => x !== store.an);

  render(root, html`
    <div class="row" style="margin-bottom:16px;gap:8px">
      <div class="strong">Sezonul ${b.an}</div><span class="muted small">${intervalText(b.an)}</span>
      <span class="spacer"></span>
      <label class="row small muted" style="gap:6px">Compară cu
        <select class="select select-sm" data-comparat style="width:auto">${ani.map((x) => html`<option value="${x}" ${x === a.an ? "selected" : ""}>${x}</option>`)}</select></label>
      <button class="btn btn-sm" data-print>${icon("printer")}<span class="hide-mobile">Tipărește / PDF</span></button>
    </div>

    <div class="kpis">
      ${kpi("people", "Arendași activi", fmtInt(b.arendasi_activi), html`${delta(a.arendasi_activi, b.arendasi_activi)} față de ${a.an}`)}
      ${kpi("person-plus", "Arendași adăugați", fmtInt(b.adaugati), `${a.adaugati} în ${a.an}`)}
      ${kpi("file-earmark-x", "Rezilieri", fmtInt(b.reziliati), `${a.reziliati} în ${a.an}`)}
      ${kpi("file-earmark-check", "Contracte noi", fmtInt(b.contracte_noi), `${b.transferuri} transferuri de teren`)}
      ${kpi("map", "Suprafață arendată", fmtHa(b.suprafata_ha), "situația actuală")}
    </div>

    <div class="grid grid-2">
      <div class="card"><div class="card-header"><h2>Plata arendei ${b.an}</h2><span class="sub">${fmtPct(pctB)} achitat</span></div>
        <div class="card-body stack" style="gap:10px">
          <div class="meter" role="meter" aria-valuenow="${Math.round(pctB * 100)}" aria-valuemin="0" aria-valuemax="100" aria-label="Achitat"><span style="width:${(pctB * 100).toFixed(1)}%"></span></div>
          <div class="meter-legend"><span>Datorat <b class="num">${fmtKg(pB.datorat_kg)}</b></span><span>Plătit <b class="num">${fmtKg(pB.platit_kg)}</b></span><span>Rest <b class="num">${fmtKg(pB.rest_kg)}</b></span></div>
          <div class="meter-legend"><span>Plăți înregistrate <b class="num">${fmtInt(pB.nr_plati)}</b></span><span>Plătit în bani <b class="num">${fmtLei(pB.lei_platiti)}</b></span></div>
          ${["grau", "porumb", "bani"].filter((k) => pB.pe_cereala[k].datorat > 0).map((k) => {
            const v = pB.pe_cereala[k], pc = v.datorat ? v.platit / v.datorat : 0;
            return html`<div style="margin-top:6px"><div class="row small" style="justify-content:space-between"><span>${badgeCereala(k)}</span>
              <span class="num">${fmtKg(v.platit)} din ${fmtKg(v.datorat)} · <b>${fmtPct(pc)}</b></span></div>
              <div class="meter ${k}" style="margin-top:6px"><span style="width:${(pc * 100).toFixed(1)}%"></span></div></div>`;
          })}
          <div class="label" style="margin-top:8px">Ce primesc arendașii</div>
          <div style="display:flex;height:12px;border-radius:999px;overflow:hidden;gap:2px">
            ${["grau", "porumb", "bani"].map((k) => b.preferinte[k] ? html`<span title="${b.preferinte[k]} arendași" style="flex:${b.preferinte[k]};background:${k === "grau" ? "#c8961e" : k === "porumb" ? "#b5a100" : "#2f6fca"}"></span>` : "")}
          </div>
          <div class="row small" style="gap:8px">${["grau", "porumb", "bani"].map((k) => html`${badgeCereala(k)}<span class="num">${b.preferinte[k]} (${fmtPct(b.preferinte[k] / totPref)})</span>`)}</div>
        </div></div>

      <div class="card"><div class="card-header"><h2>${a.an} → ${b.an}</h2><span class="sub">comparație</span></div>
        <div class="card-body">${barePereche([
          ["Arendă plătită (kg)", pA.platit_kg, pB.platit_kg, fmtKg],
          ["Plătit în bani", pA.lei_platiti, pB.lei_platiti, fmtLei],
          ["Total recoltat", a.magazie.total_recoltat_kg, b.magazie.total_recoltat_kg, fmtKg],
          ["Încasat din vânzări", a.magazie.total_vanzari_lei, b.magazie.total_vanzari_lei, fmtLei],
        ], a.an, b.an)}</div></div>
    </div>

    <div class="card" style="margin-top:18px"><div class="card-header"><h2>Magazie ${b.an}</h2><span class="sub">total recoltat = magazie + sămânță + arendă + vândut · fiecare an pornește de la zero</span></div>
      <div class="dt-wrap"><table class="dt">
        <thead><tr><th>Produs</th><th class="right">Total recoltat</th><th class="right">În magazie</th><th class="right hide-lt-1100">Sămânță</th><th class="right">Arendă</th><th class="right">Vândut</th><th class="right hide-lt-1100">Încasat</th><th class="right hide-lt-1280">Preț mediu</th><th class="right hide-lt-1440">${a.an}: recoltat</th></tr></thead>
        <tbody>${b.magazie.produse.filter((p) => !p.samanta_pentru).map((p) => {
          const pa = a.magazie.produse.find((x) => x.produs === p.produs);
          return html`<tr>
            <td class="m-title col-titlu" data-label="Produs"><span class="cell-title">${PRODUSE[p.produs] || p.eticheta}</span></td>
            <td class="right num strong" data-label="Total recoltat">${fmtKg(p.recoltat_total)}</td>
            <td class="right num" data-label="În magazie">${fmtKg(p.intrari)}</td>
            <td class="right num hide-lt-1100" data-label="Sămânță">${fmtKg(p.intrat_samanta)}</td>
            <td class="right num" data-label="Arendă">${fmtKg(p.arenda)}</td>
            <td class="right num" data-label="Vândut">${fmtKg(p.vandut_kg)}</td>
            <td class="right num hide-lt-1100" data-label="Încasat">${fmtLei(p.vandut_lei)}</td>
            <td class="right num hide-lt-1280" data-label="Preț mediu">${p.pret_mediu ? fmtPret(p.pret_mediu) : "—"}</td>
            <td class="right num muted hide-lt-1440" data-label="${a.an}: recoltat">${pa ? fmtKg(pa.recoltat_total) : "—"}</td>
          </tr>`;
        })}</tbody></table></div></div>

    <div class="card" style="margin-top:18px"><div class="card-header"><h2>Tabel comparativ</h2></div>
      <div class="dt-wrap"><table class="dt">
        <thead><tr><th>Indicator</th><th class="right">${a.an}</th><th class="right">${b.an}</th><th class="right">Diferență</th></tr></thead>
        <tbody>${[
          ["Arendași activi", a.arendasi_activi, b.arendasi_activi, fmtInt],
          ["Arendași adăugați", a.adaugati, b.adaugati, fmtInt],
          ["Rezilieri", a.reziliati, b.reziliati, fmtInt, true],
          ["Contracte noi", a.contracte_noi, b.contracte_noi, fmtInt],
          ["Transferuri de teren", a.transferuri, b.transferuri, fmtInt],
          ["Arendă datorată*", pA.datorat_kg, pB.datorat_kg, fmtKg, null],
          ["Arendă plătită", pA.platit_kg, pB.platit_kg, fmtKg],
          ["Rest neplătit", pA.rest_kg, pB.rest_kg, fmtKg, true],
          ["Plătit în bani", pA.lei_platiti, pB.lei_platiti, fmtLei],
          ["Arendași pe grâu", a.preferinte.grau, b.preferinte.grau, fmtInt, null],
          ["Arendași pe porumb", a.preferinte.porumb, b.preferinte.porumb, fmtInt, null],
          ["Arendași plătiți în bani", a.preferinte.bani, b.preferinte.bani, fmtInt, null],
          ["Total recoltat", a.magazie.total_recoltat_kg, b.magazie.total_recoltat_kg, fmtKg],
          ["Băgat în magazie (cu sămânța)", a.magazie.total_intrari_kg, b.magazie.total_intrari_kg, fmtKg, null],
          ["Vândut direct din câmp", a.magazie.total_vandut_kg, b.magazie.total_vandut_kg, fmtKg],
          ["Încasat din vânzări", a.magazie.total_vanzari_lei, b.magazie.total_vanzari_lei, fmtLei],
        ].map(([l, va, vb, fmt, inv]) => html`<tr>
          <td class="m-title" data-label="Indicator"><span class="cell-title" style="font-weight:500">${l}</span></td>
          <td class="right num muted" data-label="${a.an}">${fmt(va)}</td>
          <td class="right num strong" data-label="${b.an}">${fmt(vb)}</td>
          <td class="right" data-label="Diferență">${delta(va, vb, fmt, inv)}</td></tr>`)}</tbody></table></div></div>

    <div class="grid grid-3" style="margin-top:18px;grid-template-columns:repeat(auto-fit,minmax(260px,1fr))">
      ${lista(`Arendași adăugați în ${b.an}`, "person-plus", b.adaugati_lista.map((n) => html`<div class="title">${n}</div>`), "Niciun arendaș nou în acest an.")}
      ${lista(`Rezilieri în ${b.an}`, "file-earmark-x", b.reziliati_lista.map((r) => html`<div class="title">${r.nume}</div><div class="small muted">${r.motiv}</div>`), "Nicio reziliere în acest an.")}
      ${lista(`Au schimbat ce primesc (${a.an} → ${b.an})`, "arrow-left-right", c.schimbari_cereala.map((s) => html`<div class="title">${s.nume}</div><div class="row small" style="gap:6px;margin-top:3px">${badgeCereala(s.de_la)}${icon("arrow-right")}${badgeCereala(s.la)}</div>`), "Nimeni nu și-a schimbat opțiunea.")}
    </div>
    <p class="small muted" style="margin-top:14px">* Arenda datorată se calculează pe suprafața arendată în prezent (aplicația nu păstrează suprafața din anii trecuți).</p>
    ${c.dosare_fara_data_creare ? html`<p class="small muted" style="margin-top:14px">${icon("info-circle")} ${c.dosare_fara_data_creare} dosare au fost create înainte ca aplicația să rețină data adăugării; ele nu apar la „arendași adăugați”.</p>` : ""}`);

  root.querySelector("[data-comparat]").addEventListener("change", (e) => { anComparat = +e.target.value; incarca(); });
  root.querySelector("[data-print]").addEventListener("click", () => window.print());
}

function lista(titlu, ic, elemente, gol) {
  return html`<div class="card"><div class="card-header"><h2>${icon(ic)} ${titlu}</h2><span class="sub">${elemente.length || ""}</span></div>
    <ul class="list" style="max-height:340px;overflow:auto">${elemente.length ? elemente.map((e) => html`<li class="list-item"><div class="grow">${e}</div></li>`) : html`<li class="list-empty">${gol}</li>`}</ul></div>`;
}

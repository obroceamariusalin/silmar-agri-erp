// Magazie: situația cerealelor pe anul agricol (intrări, arendă dată automat, vânzări, stoc).
import { api } from "../api.js";
import { fmtData, fmtKg, fmtLei, fmtPret, isoAzi, parseNr } from "../format.js";
import { intervalAnAgricol, store } from "../store.js";
import { DataTable } from "../table.js";
import {
  aratoEroriServer, confirma, cuIncarcare, curataErori, eroare, eroareCamp, field, html, icon, ok, openModal, render, valori,
} from "../ui.js";

export const titlu = "Magazie";
export const sub = () => `Situația cerealelor · anul agricol ${store.an}`;

export const PRODUSE = {
  grau: "🌾 Grâu", porumb: "🌽 Porumb", grau_samanta: "🌱 Grâu de sămânță", porumb_samanta: "🌱 Porumb de sămânță",
  floarea_soarelui: "🌻 Floarea-soarelui", orz: "Orz", rapita: "Rapiță", altul: "Altele",
};
const TIPURI = {
  intrare: ["ok", "box-arrow-in-down", "Intrare"],
  vanzare: ["info", "cash-coin", "Vânzare"],
  iesire: ["warn", "box-arrow-up", "Altă ieșire"],
};
const badgeTip = (t) => { const [c, i, l] = TIPURI[t] || ["", "dot", t]; return html`<span class="badge badge-${c}">${icon(i)}${l}</span>`; };
const tone = (kg) => (Math.abs(kg) >= 10000 ? `${(kg / 1000).toLocaleString("ro-RO", { maximumFractionDigits: 1 })} t` : fmtKg(kg));

let root, tabel, miscari = [], situatie = null;
const filtre = { tip: "", produs: "" };

export function mount(el) {
  root = el;
  render(root, html`
    <div class="row" style="margin-bottom:16px;gap:8px">
      <button class="btn btn-primary" data-nou="intrare">${icon("box-arrow-in-down")} Intrare în magazie</button>
      <button class="btn" data-nou="vanzare" title="Vânzare direct din câmp, la recoltare">${icon("cash-coin")} Vânzare din câmp</button>
      <button class="btn" data-nou="iesire">${icon("box-arrow-up")} Altă ieșire</button>
    </div>
    <div data-sumar><div class="skeleton" style="height:120px"></div></div>
    <div class="grid grid-2" style="margin-top:18px" data-produse></div>
    <div class="card" style="margin-top:18px">
      <div class="card-header"><h2>Mișcări ${store.an}</h2><span class="sub">Vânzările și arenda pleacă direct din câmp; în magazie rămâne doar ce bagi tu</span>
        <div class="actions"><button class="btn btn-sm" data-csv>${icon("filetype-csv")}<span class="hide-mobile">Export CSV</span></button></div></div>
      <div class="toolbar">
        <select class="select select-sm" data-f="tip" aria-label="Tip"><option value="">Toate tipurile</option>
          ${Object.entries(TIPURI).map(([k, v]) => html`<option value="${k}">${v[2]}</option>`)}</select>
        <select class="select select-sm" data-f="produs" aria-label="Produs"><option value="">Toate produsele</option>
          ${Object.entries(PRODUSE).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select>
      </div>
      <div data-table></div>
    </div>`);

  tabel = new DataTable(root.querySelector("[data-table]"), {
    storageKey: "magazie", sort: { key: "data", dir: -1 },
    emptyText: "Nicio mișcare înregistrată în acest an.", emptyIcon: "box-seam",
    columns: [
      { key: "data", label: "Data", mobile: "title", value: (m) => m.data, csv: (m) => fmtData(m.data),
        render: (m) => html`<span class="cell-title">${fmtData(m.data)}</span> <span class="cell-sub doar-mobil">· ${PRODUSE[m.produs] || m.produs}</span>` },
      { key: "tip", label: "Tip", value: (m) => m.tip, csv: (m) => TIPURI[m.tip]?.[2], render: (m) => badgeTip(m.tip) },
      { key: "produs", label: "Produs", value: (m) => m.produs, csv: (m) => PRODUSE[m.produs], mobile: "hide", render: (m) => PRODUSE[m.produs] || m.produs },
      { key: "kg", label: "Cantitate", align: "right", value: (m) => m.cantitate_kg, render: (m) => html`<span class="num strong">${fmtKg(m.cantitate_kg)}</span>` },
      { key: "pret", label: "Preț", align: "right", ascunde: 1100, value: (m) => m.pret_lei_kg ?? "", render: (m) => m.pret_lei_kg ? html`<span class="num">${fmtPret(m.pret_lei_kg)}</span>` : html`<span class="muted">—</span>` },
      { key: "valoare", label: "Valoare", align: "right", value: (m) => (m.pret_lei_kg ? m.cantitate_kg * m.pret_lei_kg : ""),
        render: (m) => m.pret_lei_kg ? html`<span class="num" style="color:var(--ok)">${fmtLei(m.cantitate_kg * m.pret_lei_kg)}</span>` : html`<span class="muted">—</span>` },
      { key: "partener", label: "Partener / observații", ascunde: 960, value: (m) => `${m.partener || ""} ${m.observatii || ""}`.trim(),
        render: (m) => html`<div>${m.partener || ""}</div><div class="cell-sub">${m.observatii || ""}</div>` },
      { key: "act", label: "", sortable: false, align: "right", mobile: "actions", csv: false,
        render: (m) => html`<div class="row-actions">
          <button class="btn btn-ghost btn-sm btn-icon" data-edit="${m.id}" aria-label="Editează">${icon("pencil")}</button>
          <button class="btn btn-ghost btn-sm btn-icon btn-danger-soft" data-del="${m.id}" aria-label="Șterge">${icon("trash3")}</button></div>` },
    ],
  });

  root.querySelectorAll("select[data-f]").forEach((s) => s.addEventListener("change", (e) => { filtre[e.target.dataset.f] = e.target.value; deseneazaTabel(true); }));
  root.addEventListener("click", async (e) => {
    const nou = e.target.closest("[data-nou]");
    if (nou) return dialogMiscare({ tip: nou.dataset.nou });
    if (e.target.closest("[data-csv]")) return tabel.exportCsv(`Magazie_${store.an}.csv`);
    const ed = e.target.closest("[data-edit]");
    if (ed) return dialogMiscare(miscari.find((m) => m.id === +ed.dataset.edit));
    const del = e.target.closest("[data-del]");
    if (del) {
      const m = miscari.find((x) => x.id === +del.dataset.del);
      if (!(await confirma({ title: "Ștergi mișcarea?", danger: true, confirmLabel: "Șterge",
        message: `${TIPURI[m.tip][2]} ${PRODUSE[m.produs]} · ${fmtKg(m.cantitate_kg)} din ${fmtData(m.data)}. O poți recupera 30 de zile din Coșul de gunoi.` }))) return;
      try { await api.del(`/api/magazie/miscari/${m.id}`); ok("Mișcare ștearsă"); await incarca(); } catch (err) { eroare(err); }
    }
  });
  incarca();
}

async function incarca() {
  try {
    [situatie, miscari] = await Promise.all([
      api.get(`/api/magazie/situatie?an=${store.an}`),
      api.get(`/api/magazie/miscari?an=${store.an}`),
    ]);
    deseneaza();
  } catch (err) { eroare(err, "Magazia nu a putut fi încărcată"); }
}

function linie(eticheta, valoare, semn = "", cls = "") {
  return html`<div class="row small" style="justify-content:space-between;padding:5px 0;border-bottom:1px dashed var(--border)">
    <span class="muted">${semn ? html`<b style="display:inline-block;width:14px">${semn}</b>` : ""}${eticheta}</span><span class="num ${cls}">${valoare}</span></div>`;
}

function deseneaza() {
  if (!root || !situatie) return;
  const s = situatie;
  render(root.querySelector("[data-sumar]"), html`
    <div class="kpis" style="margin-bottom:0">
      <div class="card kpi"><div class="kpi-label"><span class="kpi-icon">${icon("basket")}</span>Total recoltat ${s.an}</div>
        <div class="kpi-value">${tone(s.total_recoltat_kg)}</div><div class="kpi-foot">magazie + sămânță + arendă + vândut</div></div>
      <div class="card kpi"><div class="kpi-label"><span class="kpi-icon">${icon("box-seam")}</span>Rămas în magazie</div>
        <div class="kpi-value">${tone(s.total_ramas_kg)}</div><div class="kpi-foot">inclusiv sămânța</div></div>
      <div class="card kpi"><div class="kpi-label"><span class="kpi-icon">${icon("people")}</span>Dat ca arendă</div>
        <div class="kpi-value">${tone(s.total_arenda_kg)}</div><div class="kpi-foot">direct din câmp, din plățile în natură</div></div>
      <div class="card kpi"><div class="kpi-label"><span class="kpi-icon">${icon("cash-coin")}</span>Încasat din vânzări</div>
        <div class="kpi-value">${fmtLei(s.total_vanzari_lei)}</div><div class="kpi-foot">${tone(s.total_vandut_kg)} vândute direct din câmp</div></div>
    </div>`);
  render(root.querySelector("[data-produse]"), s.produse.map((p) => {
    const vandut = p.pret_mediu ? html`Vândut din câmp <span class="small">(${fmtLei(p.vandut_lei)} · medie ${fmtPret(p.pret_mediu)})</span>` : "Vândut din câmp";
    if (p.samanta_pentru) {
      // sămânța: doar ce e în magazie; intră în totalul recoltat al culturii de bază
      return html`<div class="card"><div class="card-header"><h2>${PRODUSE[p.produs] || p.eticheta}</h2>
          <span class="sub">rămas în magazie</span>
          <div class="actions"><span class="num strong" style="font-size:20px">${tone(p.ramas)}</span></div></div>
        <div class="card-body">
          ${linie("Intrat ca sămânță", fmtKg(p.intrari), "+")}
          ${p.alte_iesiri ? linie("Alte ieșiri", fmtKg(p.alte_iesiri), "−") : ""}
          ${linie(html`<b>Rămas în magazie</b>`, html`<b>${fmtKg(p.ramas)}</b>`, "=")}
          <div class="small muted" style="margin-top:10px">${icon("info-circle")} Inclus în totalul recoltat la ${PRODUSE[p.samanta_pentru]}.</div>
        </div></div>`;
    }
    return html`<div class="card"><div class="card-header"><h2>${PRODUSE[p.produs] || p.eticheta}</h2>
        <span class="sub">total recoltat</span>
        <div class="actions"><span class="num strong" style="font-size:20px">${tone(p.recoltat_total)}</span></div></div>
      <div class="card-body">
        ${linie("Intrat în magazie", fmtKg(p.intrari), "+")}
        ${p.intrat_samanta ? linie("Intrat ca sămânță", fmtKg(p.intrat_samanta), "+") : ""}
        ${p.arenda || p.arenda_ramasa ? linie("Dat ca arendă (direct din câmp)", fmtKg(p.arenda), "+") : ""}
        ${linie(vandut, fmtKg(p.vandut_kg), "+")}
        ${linie(html`<b>Total recoltat</b>`, html`<b>${fmtKg(p.recoltat_total)}</b>`, "=")}
        <div class="callout" style="margin-top:12px;flex-direction:column;gap:6px">
          <div class="row small" style="justify-content:space-between"><span>${icon("box-seam")} Rămas în magazie</span><b class="num">${fmtKg(p.ramas)}</b></div>
          ${p.alte_iesiri ? html`<div class="row small" style="justify-content:space-between"><span>Alte ieșiri din magazie</span><b class="num">${fmtKg(p.alte_iesiri)}</b></div>` : ""}
          ${p.arenda_ramasa > 0 ? html`<div class="row small" style="justify-content:space-between"><span>${icon("people")} Mai e de dat ca arendă</span><b class="num">${fmtKg(p.arenda_ramasa)}</b></div>` : ""}
        </div>
      </div></div>`;
  }));
  deseneazaTabel();
}

function deseneazaTabel(resetPage = false) {
  tabel.setRows(miscari.filter((m) => (!filtre.tip || m.tip === filtre.tip) && (!filtre.produs || m.produs === filtre.produs)), { resetPage });
}

export function update() {
  // schimbarea anului agricol sau o plată nouă în natură schimbă situația -> reîncărcăm
  if (root) incarca();
}

function dialogMiscare(m) {
  const editare = Boolean(m?.id);
  let tip = m?.tip || "intrare";
  const [deLa, panaLa] = intervalAnAgricol(store.an);
  const azi = isoAzi();
  const dataImplicita = azi >= deLa && azi < panaLa ? azi : deLa;
  const modal = openModal({
    title: editare ? "Editează mișcarea" : "Mișcare nouă în magazie", sub: `Anul agricol ${store.an}`, iconName: "box-seam", size: "md",
    body: html`<form class="form-grid" novalidate data-form>
      <div class="col-12 segmented" role="radiogroup" style="flex-wrap:wrap">
        ${Object.entries(TIPURI).map(([k, v]) => html`<button type="button" data-tip="${k}">${icon(v[1])} ${v[2]}</button>`)}</div>
      <div class="field col-6"><label for="f-produs">Produs</label><select class="select" id="f-produs" name="produs">
        ${Object.entries(PRODUSE).map(([k, v]) => html`<option value="${k}" ${k === (m?.produs || "grau") ? "selected" : ""}>${v}</option>`)}</select></div>
      <div class="field col-6"><label for="f-data-m">Data</label><input class="input" type="date" id="f-data-m" name="data" value="${m?.data || dataImplicita}">
        <div class="field-error" data-error-for="data"></div></div>
      ${field({ name: "cantitate_kg", label: "Cantitate (kg)", value: m?.cantitate_kg ?? "", col: 6, inputmode: "decimal", required: true, attrs: "autofocus" })}
      <div class="col-6" data-pret>${field({ name: "pret_lei_kg", label: "Preț (lei/kg)", value: m?.pret_lei_kg ?? "", col: 12, inputmode: "decimal", required: true })}</div>
      <div class="col-12 small" data-valoare></div>
      ${field({ name: "partener", label: "Cumpărător / furnizor", value: m?.partener || "", col: 12, placeholder: "Opțional" })}
      ${field({ name: "observatii", label: "Observații", value: m?.observatii || "", col: 12, placeholder: "Opțional (ex: recoltă tarla 129)" })}
    </form>`,
    footer: html`<button class="btn" data-close>Renunță</button><button class="btn btn-primary" data-save>${icon("check2")} Salvează</button>`,
  });
  const form = modal.$("[data-form]");
  form.addEventListener("submit", (e) => e.preventDefault());
  const actualizeaza = () => {
    modal.$$("[data-tip]").forEach((b) => b.classList.toggle("active", b.dataset.tip === tip));
    modal.$("[data-pret]").hidden = tip !== "vanzare";
    const kg = parseNr(form.cantitate_kg.value), pret = parseNr(form.pret_lei_kg.value);
    modal.$("[data-valoare]").textContent = tip === "vanzare" && kg > 0 && pret > 0 ? `Valoare: ${fmtLei(kg * pret)}` : "";
  };
  modal.el.addEventListener("click", (e) => { const b = e.target.closest("[data-tip]"); if (b) { tip = b.dataset.tip; actualizeaza(); } });
  form.addEventListener("input", actualizeaza);
  actualizeaza();
  modal.$("[data-save]").addEventListener("click", (e) => cuIncarcare(e.currentTarget, async () => {
    curataErori(form);
    const v = valori(form);
    const kg = parseNr(v.cantitate_kg);
    if (!(kg > 0)) return eroareCamp(form, "cantitate_kg", "Introdu o cantitate mai mare decât 0.");
    if (tip === "vanzare" && !(parseNr(v.pret_lei_kg) > 0)) return eroareCamp(form, "pret_lei_kg", "Introdu prețul de vânzare.");
    const body = { ...v, tip, an_agricol: store.an, cantitate_kg: String(kg), pret_lei_kg: tip === "vanzare" ? String(parseNr(v.pret_lei_kg)) : null };
    try {
      if (editare) await api.patch(`/api/magazie/miscari/${m.id}`, body); else await api.post("/api/magazie/miscari", body);
      modal.close();
      ok(editare ? "Mișcare actualizată" : "Mișcare adăugată", `${TIPURI[tip][2]} · ${PRODUSE[v.produs]} · ${fmtKg(kg)}`);
      await incarca();
    } catch (err) { aratoEroriServer(form, err); }
  }));
}

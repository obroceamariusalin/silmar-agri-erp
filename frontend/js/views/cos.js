// Coș de gunoi: ce s-a șters în ultimele 30 de zile poate fi restaurat.
import { api } from "../api.js";
import { deschideDosar } from "../dialogs.js";
import { fmtData } from "../format.js";
import { incarcaArendasi } from "../store.js";
import { DataTable } from "../table.js";
import { confirma, cuIncarcare, eroare, html, icon, ok, render } from "../ui.js";

export const titlu = "Coș de gunoi";
export const sub = () => "Ce ai șters în ultimele 30 de zile se poate recupera";

const TIPURI = {
  arendas: ["person-x", "Dosar arendaș"],
  teren: ["map", "Teren"],
  plata: ["cash-stack", "Plată"],
  miscare_magazie: ["box-seam", "Magazie"],
};
const ZILE = 30;

let root, tabel, intrari = [];

export function mount(el) {
  root = el;
  render(root, html`
    <div class="callout" style="margin-bottom:16px">${icon("info-circle")}
      <div>Dosarele, terenurile, plățile și mișcările din magazie șterse rămân aici <b>${ZILE} de zile</b>, apoi se șterg definitiv.
        Documentele scanate din cloud nu se pot recupera dacă ai ales să le ștergi odată cu dosarul.</div></div>
    <div class="card"><div class="card-header"><h2>Elemente șterse</h2><span class="sub" data-nr></span></div><div data-table></div></div>`);
  tabel = new DataTable(root.querySelector("[data-table]"), {
    storageKey: "cos", sort: { key: "sters", dir: -1 },
    emptyText: "Coșul e gol.", emptyIcon: "trash3",
    columns: [
      { key: "descriere", label: "Ce s-a șters", mobile: "title", value: (c) => c.descriere,
        render: (c) => html`<div class="cell-title" style="font-weight:500">${c.descriere}</div>` },
      { key: "tip", label: "Tip", value: (c) => TIPURI[c.tip]?.[1] || c.tip,
        render: (c) => html`<span class="badge">${icon(TIPURI[c.tip]?.[0] || "dot")}${TIPURI[c.tip]?.[1] || c.tip}</span>` },
      { key: "sters", label: "Șters la", value: (c) => c.sters_la,
        render: (c) => html`<div class="num">${new Date(c.sters_la).toLocaleString("ro-RO", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}</div>
          <div class="cell-sub">${c.sters_de || ""}</div>` },
      { key: "ramas", label: "Se șterge definitiv", ascunde: 960, value: (c) => zileRamase(c),
        render: (c) => { const z = zileRamase(c); return html`<span class="badge ${z <= 3 ? "badge-warn" : ""}">${z <= 0 ? "azi" : `în ${z} zile`}</span>`; } },
      { key: "act", label: "", sortable: false, align: "right", mobile: "actions", csv: false,
        render: (c) => html`<div class="row-actions">
          <button class="btn btn-sm btn-primary" data-restaurare="${c.id}">${icon("arrow-counterclockwise")} Restaurează</button>
          <button class="btn btn-ghost btn-sm btn-icon btn-danger-soft" data-definitiv="${c.id}" aria-label="Șterge definitiv" title="Șterge definitiv">${icon("x-lg")}</button></div>` },
    ],
  });
  root.addEventListener("click", async (e) => {
    const r = e.target.closest("[data-restaurare]");
    if (r) {
      const c = intrari.find((x) => x.id === +r.dataset.restaurare);
      return cuIncarcare(r, async () => {
        try {
          const rez = await api.post(`/api/cos/${c.id}/restaurare`);
          if (c.tip !== "miscare_magazie") await incarcaArendasi();
          ok("Restaurat", c.descriere);
          await incarca();
          if (rez.arendas_id && c.tip === "arendas") deschideDosar(rez.arendas_id);
        } catch (err) { eroare(err, "Nu s-a putut restaura"); }
      });
    }
    const d = e.target.closest("[data-definitiv]");
    if (d) {
      const c = intrari.find((x) => x.id === +d.dataset.definitiv);
      if (!(await confirma({ title: "Ștergi definitiv?", danger: true, confirmLabel: "Șterge definitiv", message: `${c.descriere}. Nu mai poate fi recuperat.` }))) return;
      try { await api.del(`/api/cos/${c.id}`); ok("Șters definitiv"); await incarca(); } catch (err) { eroare(err); }
    }
  });
  incarca();
}

function zileRamase(c) {
  const expira = new Date(c.sters_la).getTime() + ZILE * 86400000;
  return Math.ceil((expira - Date.now()) / 86400000);
}

async function incarca() {
  try {
    intrari = await api.get("/api/cos");
    root.querySelector("[data-nr]").textContent = intrari.length ? `${intrari.length} elemente` : "";
    tabel.setRows(intrari);
  } catch (err) { eroare(err, "Coșul nu a putut fi încărcat"); }
}

export function update() { /* coșul nu depinde de anul agricol */ }

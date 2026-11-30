import { api } from "../api.js";
import { deschideDosar, descarcaRaport } from "../dialogs.js";
import { collator, fmtData, fmtHa, fmtInt, fmtKg, fmtLei, normalizeaza, parseNr, roundKg, sumHa } from "../format.js";
import {
  activInAn, cereala, datorat, felPrimit, haOm, incarcaArendasi, leiPlatit, platiDeVerificat, preferinta, primit, memoreazaPret, platit, rest, statusPlata, store, ultimulPret,
} from "../store.js";
import { DataTable, meniuSortare } from "../table.js";
import { $, badgeCereala, confirma, cuIncarcare, debounce, eroare, html, icon, ok, render } from "../ui.js";

export const titlu = "Plăți arendă";
export const sub = () => `Bilanțul plăților în natură · anul agricol ${store.an}`;

let root, tabel;
const filtre = { q: "", cereala: "", status: "", localitate: "", primit: "" };

const STATUS = {
  achitat: ["ok", "check-circle", "Achitat"],
  partial: ["warn", "circle-half", "Parțial"],
  neachitat: ["danger", "exclamation-circle", "Neachitat"],
  fara_teren: ["", "dash-circle", "Fără teren"],
};
/** Cea mai recentă plată a arendașului în anul agricol selectat (după data operațiunii, apoi id). */
function ultimaPlata(om) {
  let ultima = null;
  for (const p of om.plati) {
    if (p.anul_agricol !== store.an) continue;
    if (!ultima || (p.data_operatiune || "") > (ultima.data_operatiune || "")
        || ((p.data_operatiune || "") === (ultima.data_operatiune || "") && p.id > ultima.id)) ultima = p;
  }
  return ultima;
}
const FEL = { grau: "Grâu", porumb: "Porumb", ambele: "Grâu și porumb", bani: "Bani", mixt: "Bani și cereale", nimic: "Nimic încă" };

/** Ce a primit efectiv (după cereala salvată la fiecare plată); opțiunea de pe tabel apare mic doar dacă diferă. */
function celulaPrimit(r) {
  const { x } = r;
  const randuri = [];
  if (x.grau) randuri.push(html`<span class="badge badge-grau">🌾 Grâu${x.porumb ? html` <span class="num">${fmtKg(x.grau)}</span>` : ""}</span>`);
  if (x.porumb) randuri.push(html`<span class="badge badge-porumb">🌽 Porumb${x.grau ? html` <span class="num">${fmtKg(x.porumb)}</span>` : ""}</span>`);
  if (x.lei) randuri.push(html`<span class="badge badge-bani">💵 ${fmtLei(x.lei)}</span>`);
  const optiune = { grau: "Grâu", porumb: "Porumb", bani: "Bani" }[r.cer];
  const difera = r.fel !== r.cer && r.fel !== "nimic";
  return html`<div class="stack" style="gap:4px;align-items:flex-start">
    ${randuri.length ? randuri : html`<span class="muted small">nimic încă</span>`}
    ${difera || r.fel === "nimic" ? html`<span class="cell-sub" title="Opțiunea anului: trece pe tabelul primăriei și în borderou">pe tabel: ${optiune}${r.pref.mostenita ? ` (din ${r.pref.an})` : ""}</span>` : ""}
    ${r.deVerificat ? html`<span class="badge badge-warn" title="${r.deVerificat} plăți neconfirmate">${icon("exclamation-triangle")}De verificat</span>` : ""}
  </div>`;
}

const badgeStatus = (s) => { const [c, i, t] = STATUS[s]; return html`<span class="badge ${c ? `badge-${c}` : ""}">${icon(i)}${t}</span>`; };

export function mount(el) {
  root = el;
  render(root, html`
    <div class="card">
      <div class="card-header">
        <h2>Situația plăților</h2>
        <div class="actions">
          <button class="btn btn-sm" data-act="csv-tabel">${icon("filetype-csv")}<span class="hide-mobile">Export CSV</span></button>
          <button class="btn btn-sm" data-act="borderou">${icon("file-earmark-excel")}<span class="hide-mobile">Borderou Excel</span></button>
          <button class="btn btn-sm" data-act="primarie">${icon("file-earmark-word")}<span class="hide-mobile">Tabel primărie</span></button>
        </div>
      </div>
      <div class="toolbar">
        <div class="input-icon">${icon("search")}<input class="input input-sm" type="search" placeholder="Caută nume, CNP, localitate…" data-f="q" value="${filtre.q}"></div>
        <select class="select select-sm" data-f="cereala" aria-label="Cereală">
          <option value="">Opțiune tabel: toate</option><option value="grau">Pe tabel: 🌾 Grâu</option><option value="porumb">Pe tabel: 🌽 Porumb</option><option value="bani">Pe tabel: 💵 Bani</option>
        </select>
        <select class="select select-sm" data-f="primit" aria-label="Ce a primit">
          <option value="">Ce a primit: tot</option><option value="grau">Doar grâu</option><option value="porumb">Doar porumb</option>
          <option value="ambele">Grâu și porumb</option><option value="bani">Doar bani</option><option value="mixt">Bani și cereale</option><option value="nimic">Nimic încă</option>
        </select>
        <select class="select select-sm" data-f="status" aria-label="Status plată">
          <option value="">Toate statusurile</option><option value="neachitat">Neachitat</option><option value="partial">Parțial</option><option value="achitat">Achitat</option>
          <option value="de_verificat">⚠ Plăți de verificat</option>
        </select>
        <select class="select select-sm" data-f="localitate" aria-label="Localitate"></select>
        <select class="select select-sm" data-sortare aria-label="Sortare"></select>
      </div>
      <div class="chips" data-chips></div>
      <div data-table></div>
    </div>
    <div class="bulkbar" data-bulk hidden>
      <span class="count" data-count></span>
      <button class="btn btn-sm btn-ghost" data-bulk-act="grau">🌾 Setează grâu</button>
      <button class="btn btn-sm btn-ghost" data-bulk-act="porumb">🌽 Setează porumb</button>
      <button class="btn btn-sm btn-ghost" data-bulk-act="bani">💵 Setează bani</button>
      <button class="btn btn-sm btn-primary" data-bulk-act="plata">${icon("check2-all")} Plată completă</button>
      <button class="btn btn-sm btn-ghost btn-icon" data-bulk-act="clear" aria-label="Deselectează">${icon("x-lg")}</button>
    </div>`);

  root.querySelector("[data-f=cereala]").value = filtre.cereala;
  root.querySelector("[data-f=primit]").value = filtre.primit;
  root.querySelector("[data-f=status]").value = filtre.status;

  tabel = new DataTable(root.querySelector("[data-table]"), {
    storageKey: "plati", selectable: true, sort: { key: "nume", dir: 1 },
    sorters: { adaugat: (r) => r.om.id },
    emptyText: "Niciun arendaș nu corespunde filtrelor.", emptyIcon: "search",
    onRowClick: (r) => deschideDosar(r.om.id, "plati"),
    onSelect: (ids) => {
      const bar = $("[data-bulk]", root);
      bar.hidden = ids.length === 0;
      $("[data-count]", root).textContent = `${ids.length} selectați`;
    },
    rowKey: (r) => r.om.id,
    columns: [
      { key: "nume", label: "Arendaș", mobile: "title", value: (r) => r.om.nume_complet,
        render: (r) => html`<div class="cell-title">${r.om.nume_complet}</div><div class="cell-sub">${r.om.localitate || "—"}</div>` },
      { key: "ha", label: "Suprafață", align: "right", ascunde: 960, value: (r) => r.ha, render: (r) => html`<span class="num">${fmtHa(r.ha)}</span>`,
        footer: (rows) => html`<span class="num">${fmtHa(sumHa(rows.map((r) => r.ha)))}</span>` },
      { key: "cereala", label: "A primit", value: (r) => r.fel, csv: (r) => FEL[r.fel], render: (r) => celulaPrimit(r) },
      { key: "datorat", label: "Datorat", align: "right", ascunde: 1440, value: (r) => r.dat, render: (r) => html`<span class="num">${fmtKg(r.dat)}</span>`,
        footer: (rows) => html`<span class="num">${fmtKg(rows.reduce((s, r) => s + r.dat, 0))}</span>` },
      { key: "platit", label: "Plătit", align: "right", value: (r) => r.plat, csv: (r) => r.plat,
        render: (r) => html`<div class="num" style="color:var(--ok)">${fmtKg(r.plat)}</div>`,
        footer: (rows) => html`<span class="num">${fmtKg(rows.reduce((s, r) => s + r.plat, 0))}</span>` },
      { key: "primit_grau", label: "Grâu primit", align: "right", ascunde: 1700, value: (r) => r.x.grau,
        render: (r) => r.x.grau ? html`<span class="num">${fmtKg(r.x.grau)}</span>` : html`<span class="muted">—</span>`,
        footer: (rows) => html`<span class="num">${fmtKg(rows.reduce((s, r) => s + r.x.grau, 0))}</span>` },
      { key: "primit_porumb", label: "Porumb primit", align: "right", ascunde: 1700, value: (r) => r.x.porumb,
        render: (r) => r.x.porumb ? html`<span class="num">${fmtKg(r.x.porumb)}</span>` : html`<span class="muted">—</span>`,
        footer: (rows) => html`<span class="num">${fmtKg(rows.reduce((s, r) => s + r.x.porumb, 0))}</span>` },
      { key: "rest", label: "Rest", align: "right", value: (r) => r.rest,
        render: (r) => html`<span class="num strong" style="color:${r.rest > 0.5 ? "var(--danger)" : "var(--muted)"}">${fmtKg(Math.max(r.rest, 0))}</span>`,
        footer: (rows) => html`<span class="num">${fmtKg(rows.reduce((s, r) => s + Math.max(r.rest, 0), 0))}</span>` },
      { key: "status", label: "Status", value: (r) => ["neachitat", "partial", "achitat", "fara_teren"].indexOf(r.status), csv: (r) => STATUS[r.status][2], render: (r) => badgeStatus(r.status) },
      // data+ora completă pentru sortare corectă și între plățile din aceeași zi
      { key: "ultima", label: "Ultima plată", ascunde: 1100, value: (r) => r.ultima?.data_operatiune || "", csv: (r) => fmtData(r.ultima?.data_operatiune),
        render: (r) => r.ultima
          ? html`<div class="num">${fmtData(r.ultima.data_operatiune)}</div><div class="cell-sub">${r.ultima.tip_plata === "bani" ? fmtLei(r.ultima.suma_lei) : fmtKg(r.ultima.cantitate_kg)}</div>`
          : html`<span class="muted">—</span>` },
      { key: "act", label: "", sortable: false, align: "right", mobile: "actions", csv: false,
        render: (r) => html`<button class="btn btn-sm dt-act" data-open="${r.om.id}" title="Deschide dosarul" aria-label="Deschide dosarul">${icon("folder2-open")}<span class="dt-act-label">Dosar</span></button>` },
    ],
  });

  meniuSortare(root.querySelector("[data-sortare]"), tabel, [
    { id: "nume", label: "Nume A–Z", sort: { key: "nume", dir: 1 } },
    { id: "ultima", label: "Ultima plată făcută", sort: { key: "ultima", dir: -1 } },
    { id: "noi", label: "Ultimii adăugați", sort: { key: "adaugat", dir: -1 } },
    { id: "ordine", label: "Ordinea adăugării", sort: { key: "adaugat", dir: 1 } },
    { id: "rest", label: "Rest de plată (mare → mic)", sort: { key: "rest", dir: -1 } },
  ]);

  const aplica = () => update(true);
  root.querySelector("[data-f=q]").addEventListener("input", debounce((e) => { filtre.q = e.target.value; aplica(); }));
  root.querySelectorAll("select[data-f]").forEach((s) => s.addEventListener("change", (e) => { filtre[e.target.dataset.f] = e.target.value; aplica(); }));
  root.addEventListener("click", onClick);
  update();
}

async function onClick(e) {
  if (e.target.closest("[data-chip-verificat]")) {
    filtre.status = "de_verificat";
    root.querySelector("[data-f=status]").value = "de_verificat";
    return update(true);
  }
  const open = e.target.closest("[data-open]");
  if (open) return deschideDosar(+open.dataset.open, "plati");
  const act = e.target.closest("[data-act]");
  if (act) {
    if (act.dataset.act === "csv-tabel") return tabel.exportCsv(`Plati_${store.an}.csv`);
    return descarcaRaport(act.dataset.act, act);
  }
  const b = e.target.closest("[data-bulk-act]");
  if (!b) return;
  const ids = tabel.getSelected();
  const a = b.dataset.bulkAct;
  if (a === "clear") return tabel.clearSelection();
  if (a === "grau" || a === "porumb" || a === "bani") {
    return cuIncarcare(b, async () => {
      try {
        const r = await api.post("/api/arendasi/preferinte-multiple", { ids, anul_agricol: store.an, tip_cereala: a });
        await incarcaArendasi();
        ok("Preferințe actualizate", r.mesaj);
      } catch (err) { eroare(err); }
    });
  }
  if (a === "plata") {
    const sel = store.arendasi.filter((om) => ids.includes(om.id));
    const deDat = roundKg(sel.reduce((s, om) => s + Math.max(rest(om), 0), 0));
    const inBani = sel.filter((om) => cereala(om) === "bani" && rest(om) > 0);
    const kgBani = roundKg(inBani.reduce((s, om) => s + rest(om), 0));
    const r0 = await confirma({
      title: "Înregistrezi plata completă?", confirmLabel: "Da, înregistrează",
      message: `Se va înregistra restul de plată pentru ${ids.length} arendași, anul ${store.an}: total ${fmtKg(deDat)}. Cei deja achitați sunt ignorați.`,
      extra: inBani.length ? html`
        <div class="callout" style="margin-bottom:12px">💵 <div>${inBani.length} arendași sunt plătiți în bani (${fmtKg(kgBani)} echivalent).</div></div>
        <div class="field"><label for="f-pret-bulk">Preț lei/kg pentru plata în bani</label>
          <input class="input" id="f-pret-bulk" name="pret" inputmode="decimal" placeholder="ex: 1,10" value="${ultimulPret()}"></div>` : "",
    });
    if (!r0) return;
    let pret;
    if (inBani.length) {
      pret = parseNr(r0.pret);
      if (!(pret > 0)) return eroare(new Error("Introdu un preț pe kg mai mare decât 0."), "Prețul lipsește");
      memoreazaPret(r0.pret);
    }
    return cuIncarcare(b, async () => {
      try {
        const r = await api.post("/api/arendasi/plata-totala-multipla", { ids, an: store.an, pret_lei_kg: pret ? String(pret) : null });
        await incarcaArendasi();
        tabel.clearSelection();
        ok("Plăți înregistrate", r.mesaj);
      } catch (err) { eroare(err); }
    });
  }
}

export function update(resetPage = false) {
  if (!root) return;
  const loc = root.querySelector("[data-f=localitate]");
  const localitati = [...new Set(store.arendasi.map((o) => o.localitate).filter(Boolean))].sort(collator.compare);
  render(loc, html`<option value="">Toate localitățile</option>${localitati.map((l) => html`<option ${l === filtre.localitate ? "selected" : ""}>${l}</option>`)}`);

  const q = normalizeaza(filtre.q.trim());
  const rows = store.arendasi.filter((om) => activInAn(om)).map((om) => ({
    om, ha: haOm(om), cer: cereala(om), pref: preferinta(om), dat: datorat(om), plat: platit(om), rest: rest(om), status: statusPlata(om), lei: leiPlatit(om),
    ultima: ultimaPlata(om), x: primit(om), fel: felPrimit(om), deVerificat: platiDeVerificat(om).length,
  })).filter((r) =>
    (!q || normalizeaza(`${r.om.nume_complet} ${r.om.cnp || ""} ${r.om.adresa || ""}`).includes(q)) &&
    (!filtre.cereala || r.cer === filtre.cereala) &&
    (!filtre.primit || r.fel === filtre.primit) &&
    (!filtre.status || (filtre.status === "de_verificat" ? r.deVerificat > 0 : r.status === filtre.status)) &&
    (!filtre.localitate || r.om.localitate === filtre.localitate));

  const n = (s) => rows.filter((r) => r.status === s).length;
  render(root.querySelector("[data-chips]"), html`
    <span class="chip">Arendași <b>${fmtInt(rows.length)}</b></span>
    <span class="chip">Neachitați <b>${n("neachitat")}</b></span>
    <span class="chip">Parțial <b>${n("partial")}</b></span>
    <span class="chip">Achitați <b>${n("achitat")}</b></span>
    ${rows.some((r) => r.deVerificat) ? html`<button type="button" class="chip" data-chip-verificat style="cursor:pointer;border-color:#f3d9a8;color:var(--warn)" title="Plăți neconfirmate al căror produs diferă de opțiunea de pe tabel">⚠ De verificat <b>${rows.filter((r) => r.deVerificat).length}</b></button>` : ""}
    <span class="chip">Rest total <b>${fmtKg(rows.reduce((s, r) => s + Math.max(r.rest, 0), 0))}</b></span>
    <span class="chip">🌾 Grâu dat <b>${fmtKg(rows.reduce((s, r) => s + r.x.grau, 0))}</b></span>
    <span class="chip">🌽 Porumb dat <b>${fmtKg(rows.reduce((s, r) => s + r.x.porumb, 0))}</b></span>
    ${rows.some((r) => r.lei > 0) ? html`<span class="chip">💵 Plătit în bani <b>${fmtLei(rows.reduce((s, r) => s + r.lei, 0))}</b></span>` : ""}`);
  tabel.setRows(rows, { resetPage });
}

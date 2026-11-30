// Starea aplicației: datele se încarcă O SINGURĂ dată; după fiecare modificare serverul întoarce
// dosarul actualizat, iar store-ul înlocuiește doar acel arendaș (fără reîncărcarea întregii baze).
import { api } from "./api.js";
import { roundKg, sumHa } from "./format.js";

const ascultatori = new Set();

let lunaStart = 10; // 1 octombrie; valoarea finală vine de la server (/api/auth/me)

/** Anul agricol în curs: din octombrie (după recoltă) se lucrează deja pentru anul următor. */
export function anAgricolCurent(d = new Date()) {
  return d.getMonth() + 1 >= lunaStart ? d.getFullYear() + 1 : d.getFullYear();
}

/** Intervalul calendaristic al unui an agricol: [start, sfarsit) ca șiruri YYYY-MM-DD. */
export function intervalAnAgricol(an) {
  const ll = String(lunaStart).padStart(2, "0");
  return lunaStart === 1 ? [`${an}-01-01`, `${an + 1}-01-01`] : [`${an - 1}-${ll}-01`, `${an}-${ll}-01`];
}

// Anul ales manual se păstrează doar în sesiunea curentă; la o nouă deschidere pornești din sezonul în curs.
function anInitial() {
  try {
    const v = parseInt(sessionStorage.getItem("anAgricol"), 10);
    if (v > 2000) return v;
  } catch { /* storage blocat */ }
  return anAgricolCurent();
}

export function aplicaConfigAnAgricol(config) {
  if (config?.luna_start_an_agricol) lunaStart = config.luna_start_an_agricol;
  let alesInSesiune = false;
  try { alesInSesiune = !!sessionStorage.getItem("anAgricol"); } catch { /* ignore */ }
  if (!alesInSesiune) store.an = config?.an_agricol_curent || anAgricolCurent();
}

export const store = {
  user: null,
  config: { kg_per_ha: 600 },
  an: anInitial(),
  arendasi: [],
  jurnal: null, // încărcat leneș, doar când se deschide ecranul Jurnal
  incarcat: false,
};

export const onChange = (fn) => (ascultatori.add(fn), () => ascultatori.delete(fn));
const emite = (motiv) => ascultatori.forEach((fn) => fn(motiv));

export async function incarcaArendasi() {
  store.arendasi = await api.get("/api/arendasi");
  store.incarcat = true;
  emite("arendasi");
}

export function upsertArendas(om) {
  const i = store.arendasi.findIndex((x) => x.id === om.id);
  if (i >= 0) store.arendasi[i] = om; else store.arendasi.push(om);
  emite("arendasi");
  return om;
}

export function stergeArendasLocal(id) {
  store.arendasi = store.arendasi.filter((x) => x.id !== id);
  emite("arendasi");
}

export function setAn(an) {
  store.an = an;
  try { sessionStorage.setItem("anAgricol", String(an)); } catch { /* ignore */ }
  emite("an");
}

export const getArendas = (id) => store.arendasi.find((x) => x.id === id);

/** Ani în listă: de la cel mai vechi an cu date (sau curent − 2) până la sezonul următor. Crește singură în fiecare toamnă. */
export function aniDisponibili() {
  const curent = anAgricolCurent();
  let min = curent - 2;
  let max = Math.max(curent + 1, store.an);
  for (const om of store.arendasi) {
    for (const p of om.plati) if (p.anul_agricol) min = Math.min(min, p.anul_agricol), max = Math.max(max, p.anul_agricol);
    for (const p of om.preferinte) min = Math.min(min, p.anul_agricol), max = Math.max(max, p.anul_agricol);
  }
  min = Math.min(min, store.an);
  const ani = [];
  for (let a = max; a >= min; a--) ani.push(a);
  return ani;
}

// ---------------------------------------------------------------- Calcule derivate
export const haOm = (om) => sumHa(om.terenuri.map((t) => t.suprafata_ha));
/** Alegerea pentru `an`; dacă lipsește, ultima alegere din anii anteriori (aceeași regulă ca pe server). */
export function preferinta(om, an = store.an) {
  let ultima = null;
  for (const p of om.preferinte) {
    if (p.anul_agricol <= an && p.tip_cereala && (!ultima || p.anul_agricol > ultima.anul_agricol)) ultima = p;
  }
  return ultima ? { tip: ultima.tip_cereala, an: ultima.anul_agricol, mostenita: ultima.anul_agricol !== an } : { tip: "grau", an: null, mostenita: false };
}
export const cereala = (om, an = store.an) => preferinta(om, an).tip;

/** Plată în natură al cărei produs nu se potrivește cu alegerea anului și n-a fost verificată de om
 *  (versiunea veche a site-ului salva orice plată ca „grâu”). */
export const plataDeVerificat = (om, p) =>
  p.tip_plata !== "bani" && !p.produs_confirmat && (p.produs || "grau") !== cereala(om, p.anul_agricol);
export const platiDeVerificat = (om, an = store.an) => om.plati.filter((p) => p.anul_agricol === an && plataDeVerificat(om, p));
export const datorat = (om) => roundKg(haOm(om) * store.config.kg_per_ha);
export const platit = (om, an = store.an) =>
  roundKg(om.plati.filter((p) => p.anul_agricol === an).reduce((s, p) => s + p.cantitate_kg, 0));
export const rest = (om, an = store.an) => roundKg(datorat(om) - platit(om, an));
/** Lei plătiți efectiv (doar plățile în bani) în anul dat. */
/** Ce a primit efectiv arendașul într-un an, după produsul fiecărei plăți (poate fi și jumătate-jumătate). */
export function primit(om, an = store.an) {
  const r = { grau: 0, porumb: 0, lei: 0, bani_kg: 0 };
  for (const p of om.plati) {
    if (p.anul_agricol !== an) continue;
    if (p.tip_plata === "bani") { r.lei += p.suma_lei || 0; r.bani_kg += p.cantitate_kg || 0; }
    else if (p.produs === "porumb") r.porumb += p.cantitate_kg || 0;
    else r.grau += p.cantitate_kg || 0;
  }
  for (const k of Object.keys(r)) r[k] = roundKg(r[k]);
  return r;
}

/** 'grau' | 'porumb' | 'ambele' | 'bani' | 'mixt' | 'nimic' — pentru filtre. */
export function felPrimit(om, an = store.an) {
  const x = primit(om, an);
  const are = [x.grau > 0 && "grau", x.porumb > 0 && "porumb", x.lei > 0 && "bani"].filter(Boolean);
  if (!are.length) return "nimic";
  if (are.length === 1) return are[0];
  return are.includes("bani") ? "mixt" : "ambele";
}

export const leiPlatit = (om, an = store.an) =>
  roundKg(om.plati.filter((p) => p.anul_agricol === an && p.tip_plata === "bani").reduce((s, p) => s + (p.suma_lei || 0), 0));

/** Ultimul preț lei/kg folosit (memorat local, ca să nu-l scrii de fiecare dată). */
export function ultimulPret() {
  try { return localStorage.getItem("ultimulPretLeiKg") || ""; } catch { return ""; }
}
export function memoreazaPret(p) {
  try { localStorage.setItem("ultimulPretLeiKg", String(p)); } catch { /* ignore */ }
}

/** Contractele reziliate contează la plăți doar până în anul rezilierii (inclusiv). */
export const activInAn = (om, an = store.an) =>
  om.stare !== "reziliat" || (om.data_reziliere && +om.data_reziliere.slice(0, 4) >= an);
export const esteActiv = (om) => om.stare !== "reziliat";

/** 'achitat' | 'partial' | 'neachitat' | 'fara_teren' */
export function statusPlata(om, an = store.an) {
  const d = datorat(om);
  if (d <= 0) return "fara_teren";
  const p = platit(om, an);
  if (p >= d - 0.5) return "achitat";
  return p > 0 ? "partial" : "neachitat";
}

export function toateTerenurile() {
  const out = [];
  // doar terenurile arendate efectiv (fără cele rămase în dosare reziliate)
  for (const om of store.arendasi) if (esteActiv(om)) for (const t of om.terenuri) out.push({ ...t, proprietar: om });
  return out;
}

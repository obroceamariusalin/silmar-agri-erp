"""Situația cerealelor pe un an agricol.

Reguli (stabilite cu proprietarul):
- Fiecare an pornește de la zero: ce rămâne în magazie se folosește la animale, nu se reportează.
- Arenda în natură și vânzările pleacă DIRECT din câmp, la recoltare: nu trec prin magazie.
- Sămânța (grâu / porumb de sămânță) se ține separat, dar face parte din recolta culturii de bază.

Total recoltat (pe cultură) = intrat în magazie + intrat ca sămânță + arendă dată + vândut
Rămas în magazie (pe produs) = intrat în magazie − alte ieșiri
"""
from decimal import Decimal

from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload

import models
from services import calcule

PRODUSE = {
    "grau": "Grâu", "porumb": "Porumb",
    "grau_samanta": "Grâu de sămânță", "porumb_samanta": "Porumb de sămânță",
    "floarea_soarelui": "Floarea-soarelui", "orz": "Orz", "rapita": "Rapiță", "altul": "Altele",
}
SAMANTA = {"grau_samanta": "grau", "porumb_samanta": "porumb"}   # sămânță -> cultura de bază
CU_ARENDA = ("grau", "porumb")                                    # culturile date ca arendă în natură
ZERO = Decimal("0")


def _sume_miscari(db: Session, an: int) -> dict:
    """{(produs, tip): (kg, lei)} pentru mișcările introduse manual în anul dat."""
    q = (db.query(models.MiscareMagazie.produs, models.MiscareMagazie.tip,
                  func.sum(models.MiscareMagazie.cantitate_kg),
                  func.sum(models.MiscareMagazie.cantitate_kg * func.coalesce(models.MiscareMagazie.pret_lei_kg, 0)))
         .filter(models.MiscareMagazie.an_agricol == an)
         .group_by(models.MiscareMagazie.produs, models.MiscareMagazie.tip))
    return {(produs, tip): (calcule.to_decimal(kg), calcule.to_decimal(lei)) for produs, tip, kg, lei in q}


def _arenda_in_natura(db: Session, an: int) -> dict:
    """{produs: kg} din plățile în natură ale anului (grâu / porumb).
    Plățile vechi, salvate fără produs, se socotesc după alegerea arendașului pentru acel an."""
    rez = {}
    plati = (db.query(models.Plata).options(selectinload(models.Plata.arendas).selectinload(models.Arendas.preferinte))
             .filter(func.coalesce(models.Plata.tip_plata, "natura") == "natura", models.Plata.anul_agricol == an).all())
    for p in plati:
        produs = p.produs
        if produs not in CU_ARENDA:
            produs = calcule.cereala_pentru_an(p.arendas.preferinte, an) if p.arendas else "grau"
            if produs not in CU_ARENDA:
                produs = "grau"
        rez[produs] = rez.get(produs, ZERO) + calcule.to_decimal(p.cantitate_kg)
    return rez


def _rest_arenda_de_dat(arendasi, an: int) -> dict:
    """Arenda în natură rămasă de dat în anul `an`, pe cultură (doar contractele active în acel an)."""
    rest = {p: ZERO for p in CU_ARENDA}
    for om in arendasi:
        if not calcule.activ_in_an(om, an):
            continue
        cer = calcule.cereala_pentru_an(om.preferinte, an)
        if cer not in rest:
            continue  # cei plătiți în bani nu primesc cereale
        r = calcule.kg_datorat(calcule.suprafata_totala(om.terenuri)) - calcule.kg_platit(om.plati, an)
        if r > 0:
            rest[cer] += r
    return rest


def situatie(db: Session, an: int, arendasi=None) -> dict:
    miscari = _sume_miscari(db, an)
    arenda = _arenda_in_natura(db, an)
    rest = _rest_arenda_de_dat(arendasi, an) if arendasi is not None else {p: ZERO for p in CU_ARENDA}

    def m(p, tip):
        return miscari.get((p, tip), (ZERO, ZERO))

    # date pe fiecare produs, exact cum au fost introduse
    brut = {}
    for p in PRODUSE:
        vandut_kg, vandut_lei = m(p, "vanzare")
        brut[p] = {"intrari": m(p, "intrare")[0], "alte": m(p, "iesire")[0], "vandut_kg": vandut_kg, "vandut_lei": vandut_lei}

    produse = []
    tot = {"recoltat": ZERO, "ramas": ZERO, "arenda": ZERO, "vandut_lei": ZERO, "vandut_kg": ZERO, "intrari": ZERO}
    for p, eticheta in PRODUSE.items():
        b = brut[p]
        este_samanta = p in SAMANTA
        r = {
            "produs": p, "eticheta": eticheta, "samanta_pentru": SAMANTA.get(p),
            "intrari": b["intrari"], "alte_iesiri": b["alte"],
            "vandut_kg": b["vandut_kg"], "vandut_lei": b["vandut_lei"],
            "pret_mediu": (b["vandut_lei"] / b["vandut_kg"]).quantize(Decimal("0.0001")) if b["vandut_kg"] > 0 else None,
            "ramas": b["intrari"] - b["alte"],
        }
        if not este_samanta:
            # cultura de bază adună și sămânța ei
            samante = [s for s, baza in SAMANTA.items() if baza == p]
            intrat_samanta = sum((brut[s]["intrari"] for s in samante), ZERO)
            vandut_samanta = sum((brut[s]["vandut_kg"] for s in samante), ZERO)
            r["intrat_samanta"] = intrat_samanta
            r["arenda"] = arenda.get(p, ZERO)
            r["arenda_ramasa"] = rest.get(p, ZERO)
            r["recoltat_total"] = b["intrari"] + intrat_samanta + r["arenda"] + b["vandut_kg"] + vandut_samanta
            tot["recoltat"] += r["recoltat_total"]
            tot["arenda"] += r["arenda"]
        tot["ramas"] += r["ramas"]
        tot["intrari"] += r["intrari"]
        tot["vandut_lei"] += r["vandut_lei"]
        tot["vandut_kg"] += r["vandut_kg"]
        activ = any(r.get(k, ZERO) != 0 for k in ("intrari", "vandut_kg", "alte_iesiri", "arenda", "intrat_samanta"))
        # grâul și porumbul apar mereu; restul doar dacă au ceva în acest an
        if p in CU_ARENDA or activ:
            produse.append({k: (float(v) if isinstance(v, Decimal) else v) for k, v in r.items()})

    return {
        "an": an,
        "produse": produse,
        "total_recoltat_kg": float(tot["recoltat"]),
        "total_ramas_kg": float(tot["ramas"]),
        "total_intrari_kg": float(tot["intrari"]),
        "total_arenda_kg": float(tot["arenda"]),
        "total_vandut_kg": float(tot["vandut_kg"]),
        "total_vanzari_lei": float(tot["vandut_lei"]),
    }

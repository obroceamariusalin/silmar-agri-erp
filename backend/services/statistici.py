"""Raportul sezonului și comparația între ani agricoli."""
from datetime import date
from decimal import Decimal

from sqlalchemy.orm import Session

import models
from config import LUNA_START_AN_AGRICOL
from services import calcule, magazie

ZERO = Decimal("0")


def interval_an(an: int) -> tuple[date, date]:
    """[început, sfârșit) al anului agricol: 1 octombrie anul anterior – 1 octombrie."""
    if LUNA_START_AN_AGRICOL == 1:
        return date(an, 1, 1), date(an + 1, 1, 1)
    return date(an - 1, LUNA_START_AN_AGRICOL, 1), date(an, LUNA_START_AN_AGRICOL, 1)


def _in(d, interval) -> bool:
    if d is None:
        return False
    if hasattr(d, "date"):
        d = d.date()
    return interval[0] <= d < interval[1]


def sezon(db: Session, arendasi, an: int) -> dict:
    iv = interval_an(an)
    activi = [om for om in arendasi if calcule.activ_in_an(om, an)]
    adaugati = [om for om in arendasi if _in(om.creat_la, iv)]
    reziliati = [om for om in arendasi if (om.stare or "activ") == "reziliat" and _in(om.data_reziliere, iv)]
    contracte_noi = [om for om in arendasi if _in(calcule.data_contract(om.nr_data_contract), iv)]
    transferuri = db.query(models.IstoricTeren).filter(
        models.IstoricTeren.data >= iv[0], models.IstoricTeren.data < iv[1]).count()

    pref = {"grau": 0, "porumb": 0, "bani": 0}
    datorat = platit = rest = lei = ZERO
    ha = ZERO
    nr_plati = 0
    pe_cereala = {k: {"datorat": ZERO, "platit": ZERO} for k in pref}
    for om in activi:
        cer = calcule.cereala_pentru_an(om.preferinte, an)
        pref[cer] = pref.get(cer, 0) + 1
        h = calcule.suprafata_totala(om.terenuri)
        d = calcule.kg_datorat(h)
        p = calcule.kg_platit(om.plati, an)
        ha += h
        datorat += d
        platit += min(p, d) if d > 0 else p
        rest += max(d - p, ZERO)
        pe_cereala[cer]["datorat"] += d
        pe_cereala[cer]["platit"] += min(p, d) if d > 0 else p
        for pl in om.plati:
            if pl.anul_agricol == an:
                nr_plati += 1
                if (pl.tip_plata or "natura") == "bani":
                    lei += calcule.to_decimal(pl.suma_lei)

    def f(x):
        return float(x)

    return {
        "an": an,
        "interval": [iv[0].isoformat(), iv[1].isoformat()],
        "arendasi_activi": len(activi),
        "suprafata_ha": f(calcule.rotunjeste_ha(ha)),
        "adaugati": len(adaugati),
        "adaugati_lista": sorted(om.nume_complet for om in adaugati),
        "reziliati": len(reziliati),
        "reziliati_lista": sorted(({"nume": om.nume_complet, "motiv": om.motiv_reziliere or ""} for om in reziliati), key=lambda x: x["nume"]),
        "contracte_noi": len(contracte_noi),
        "transferuri": transferuri,
        "preferinte": pref,
        "plati": {
            "datorat_kg": f(datorat), "platit_kg": f(platit), "rest_kg": f(rest), "lei_platiti": f(lei), "nr_plati": nr_plati,
            "pe_cereala": {k: {"datorat": f(v["datorat"]), "platit": f(v["platit"])} for k, v in pe_cereala.items()},
        },
        "magazie": magazie.situatie(db, an, arendasi),
    }


def comparatie(db: Session, arendasi, an_a: int, an_b: int) -> dict:
    a, b = sezon(db, arendasi, an_a), sezon(db, arendasi, an_b)
    schimbari = []
    for om in arendasi:
        if not (calcule.activ_in_an(om, an_a) and calcule.activ_in_an(om, an_b)):
            continue
        ca, cb = calcule.cereala_pentru_an(om.preferinte, an_a), calcule.cereala_pentru_an(om.preferinte, an_b)
        if ca != cb:
            schimbari.append({"nume": om.nume_complet, "de_la": ca, "la": cb})
    schimbari.sort(key=lambda x: x["nume"])
    nu_au_dosar_de_creare = sum(1 for om in arendasi if om.creat_la is None)
    return {"a": a, "b": b, "schimbari_cereala": schimbari, "dosare_fara_data_creare": nu_au_dosar_de_creare}

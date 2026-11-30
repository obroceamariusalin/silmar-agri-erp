"""Coș de gunoi: înainte de ștergere se salvează o copie JSON completă; restaurarea o reface cu aceleași id-uri."""
import json
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import Date, DateTime, Numeric, inspect
from sqlalchemy.orm import Session

import models

ZILE_PASTRARE = 30


def _utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _rand(obj) -> dict:
    out = {}
    for col in inspect(obj).mapper.column_attrs:
        v = getattr(obj, col.key)
        if isinstance(v, Decimal):
            v = str(v)
        elif isinstance(v, (date, datetime)):
            v = v.isoformat()
        out[col.key] = v
    return out


def _din_rand(model, d: dict):
    valori = {}
    for col in inspect(model).columns:
        if col.key not in d:
            continue
        v = d[col.key]
        if v is not None:
            if isinstance(col.type, DateTime):
                v = datetime.fromisoformat(v)
            elif isinstance(col.type, Date):
                v = date.fromisoformat(v)
            elif isinstance(col.type, Numeric):
                v = Decimal(v)
        valori[col.key] = v
    return model(**valori)


def _istoric_pentru(db: Session, teren_ids: list[int], arendas_id: int | None = None) -> list[dict]:
    q = db.query(models.IstoricTeren)
    cond = models.IstoricTeren.teren_id.in_(teren_ids) if teren_ids else None
    if arendas_id is not None:
        c2 = (models.IstoricTeren.de_la_id == arendas_id) | (models.IstoricTeren.la_id == arendas_id)
        cond = c2 if cond is None else (cond | c2)
    return [_rand(i) for i in q.filter(cond).all()] if cond is not None else []


def pune_in_cos(db: Session, tip: str, obj, descriere: str, utilizator: str | None) -> None:
    """Salvează copia; apelantul face apoi db.delete(obj) și commit (în aceeași tranzacție)."""
    if tip == "arendas":
        teren_ids = [t.id for t in obj.terenuri]
        date_ = {
            "arendas": _rand(obj),
            "terenuri": [_rand(t) for t in obj.terenuri],
            "plati": [_rand(p) for p in obj.plati],
            "preferinte": [_rand(p) for p in obj.preferinte],
            "istoric": _istoric_pentru(db, teren_ids, obj.id),
            "succesori": [i for (i,) in db.query(models.Arendas.id).filter(models.Arendas.arendas_precedent_id == obj.id)],
        }
    elif tip == "teren":
        date_ = {"teren": _rand(obj), "istoric": _istoric_pentru(db, [obj.id])}
    else:
        date_ = {"rand": _rand(obj)}
    db.add(models.CosGunoi(tip=tip, descriere=descriere, date_json=json.dumps(date_, ensure_ascii=False), sters_de=utilizator))


def curata_expirate(db: Session) -> int:
    limita = _utcnow() - timedelta(days=ZILE_PASTRARE)
    n = db.query(models.CosGunoi).filter(models.CosGunoi.sters_la < limita).delete(synchronize_session=False)
    db.commit()
    return n


def _arendas_exista(db: Session, arendas_id: int) -> models.Arendas:
    om = db.get(models.Arendas, arendas_id)
    if not om:
        raise HTTPException(status_code=409, detail="Dosarul arendașului nu mai există. Restaurează întâi dosarul din coș.")
    return om


def _insereaza(db: Session, model, d: dict, id_nou: bool = False):
    """Reface rândul cu același id dacă e liber (păstrează legăturile); altfel primește un id nou."""
    d = dict(d)
    if id_nou or db.get(model, d.get("id")) is not None:
        d.pop("id", None)
    obj = _din_rand(model, d)
    db.add(obj)
    db.flush()
    return obj


def restaureaza(db: Session, intrare: models.CosGunoi) -> dict:
    d = json.loads(intrare.date_json)
    rez = {"tip": intrare.tip, "arendas_id": None}
    if intrare.tip == "arendas":
        a = d["arendas"]
        if a.get("cnp"):
            alt = db.query(models.Arendas).filter(models.Arendas.cnp == a["cnp"]).first()
            if alt:
                raise HTTPException(status_code=409, detail=f"CNP-ul {a['cnp']} aparține acum lui {alt.nume_complet}. Modifică-l înainte de restaurare.")
        om = _insereaza(db, models.Arendas, a)
        ids_teren = {}
        for t in d["terenuri"]:
            vechi = t["id"]
            ids_teren[vechi] = _insereaza(db, models.Teren, {**t, "arendas_id": om.id}).id
        for p in d["plati"]:
            _insereaza(db, models.Plata, {**p, "arendas_id": om.id}, id_nou=True)
        for p in d["preferinte"]:
            _insereaza(db, models.PreferintaAnuala, {**p, "arendas_id": om.id}, id_nou=True)
        refa = lambda x: om.id if x == a["id"] else x  # noqa: E731
        for i in d.get("istoric", []):
            existent = db.get(models.IstoricTeren, i["id"])
            if existent:
                db.delete(existent)
                db.flush()
            _insereaza(db, models.IstoricTeren, {**i, "teren_id": ids_teren.get(i["teren_id"], i["teren_id"]),
                                                 "de_la_id": refa(i["de_la_id"]), "la_id": refa(i["la_id"])}, id_nou=True)
        if d.get("succesori"):
            db.query(models.Arendas).filter(models.Arendas.id.in_(d["succesori"])).update(
                {"arendas_precedent_id": om.id}, synchronize_session=False)
        rez["arendas_id"] = om.id
    elif intrare.tip == "teren":
        t = d["teren"]
        _arendas_exista(db, t["arendas_id"])
        teren = _insereaza(db, models.Teren, t)
        for i in d.get("istoric", []):
            if not db.get(models.IstoricTeren, i["id"]):
                _insereaza(db, models.IstoricTeren, {**i, "teren_id": teren.id}, id_nou=True)
        rez["arendas_id"] = t["arendas_id"]
    elif intrare.tip == "plata":
        p = d["rand"]
        _arendas_exista(db, p["arendas_id"])
        _insereaza(db, models.Plata, p)
        rez["arendas_id"] = p["arendas_id"]
    elif intrare.tip == "miscare_magazie":
        _insereaza(db, models.MiscareMagazie, d["rand"])
    else:
        raise HTTPException(status_code=400, detail="Tip necunoscut în coș.")
    db.delete(intrare)
    db.commit()
    return rez

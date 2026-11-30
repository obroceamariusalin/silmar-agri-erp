from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

import models
import schemas
from database import get_db
from routers.common import query_arendasi
from security import get_current_user
from services import cos, magazie

router = APIRouter(prefix="/api/magazie", tags=["magazie"])


@router.get("/situatie")
def situatie(an: int = Query(..., ge=2000, le=2100), db: Session = Depends(get_db)):
    return magazie.situatie(db, an, query_arendasi(db).all())


@router.get("/miscari", response_model=list[schemas.MiscareResponse])
def lista(an: int = Query(..., ge=2000, le=2100), db: Session = Depends(get_db)):
    return (db.query(models.MiscareMagazie).filter(models.MiscareMagazie.an_agricol == an)
            .order_by(models.MiscareMagazie.data.desc(), models.MiscareMagazie.id.desc()).all())


@router.post("/miscari", response_model=schemas.MiscareResponse, status_code=201)
def adauga(date: schemas.MiscareCreate, db: Session = Depends(get_db)):
    m = models.MiscareMagazie(**date.model_dump())
    db.add(m)
    db.commit()
    return m


@router.patch("/miscari/{miscare_id}", response_model=schemas.MiscareResponse)
def editeaza(miscare_id: int, date: schemas.MiscareCreate, db: Session = Depends(get_db)):
    m = db.get(models.MiscareMagazie, miscare_id)
    if not m:
        raise HTTPException(status_code=404, detail="Mișcarea nu a fost găsită.")
    for k, v in date.model_dump().items():
        setattr(m, k, v)
    db.commit()
    return m


@router.delete("/miscari/{miscare_id}")
def sterge(miscare_id: int, db: Session = Depends(get_db), user: models.User = Depends(get_current_user)):
    m = db.get(models.MiscareMagazie, miscare_id)
    if not m:
        raise HTTPException(status_code=404, detail="Mișcarea nu a fost găsită.")
    tipuri = {"intrare": "Intrare", "vanzare": "Vânzare", "iesire": "Ieșire"}
    cos.pune_in_cos(db, "miscare_magazie", m,
                    f"{tipuri.get(m.tip, m.tip)} {magazie.PRODUSE.get(m.produs, m.produs)} {m.cantitate_kg} kg ({m.data:%d.%m.%Y})", user.username)
    db.delete(m)
    db.commit()
    return {"mesaj": "Mișcare ștearsă (o poți recupera din Coșul de gunoi)."}

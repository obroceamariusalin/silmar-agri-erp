from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

import models
import schemas
from database import get_db
from routers.common import reincarca
from security import get_current_user
from services import cos

router = APIRouter(prefix="/api", tags=["terenuri și plăți"])


@router.patch("/terenuri/{teren_id}", response_model=schemas.ArendasResponse)
def editeaza_teren(teren_id: int, date: schemas.TerenUpdate, db: Session = Depends(get_db)):
    teren = db.get(models.Teren, teren_id)
    if not teren:
        raise HTTPException(status_code=404, detail="Terenul nu a fost găsit.")
    for cheie, valoare in date.model_dump(exclude_unset=True).items():
        setattr(teren, cheie, valoare)
    db.commit()
    return reincarca(db, teren.arendas_id)


@router.delete("/terenuri/{teren_id}", response_model=schemas.ArendasResponse)
def sterge_teren(teren_id: int, db: Session = Depends(get_db), user: models.User = Depends(get_current_user)):
    teren = db.get(models.Teren, teren_id)
    if not teren:
        raise HTTPException(status_code=404, detail="Terenul nu a fost găsit.")
    arendas_id = teren.arendas_id
    cos.pune_in_cos(db, "teren", teren, f"Teren T. {teren.tarlaua}, P. {teren.parcela} ({teren.suprafata_ha} ha) — {teren.proprietar.nume_complet}", user.username)
    db.delete(teren)
    db.commit()
    return reincarca(db, arendas_id)


@router.delete("/plati/{plata_id}", response_model=schemas.ArendasResponse)
def sterge_plata(plata_id: int, db: Session = Depends(get_db), user: models.User = Depends(get_current_user)):
    plata = db.get(models.Plata, plata_id)
    if not plata:
        raise HTTPException(status_code=404, detail="Plata nu a fost găsită.")
    arendas_id = plata.arendas_id
    suma = f"{plata.suma_lei} lei" if plata.tip_plata == "bani" else f"{plata.cantitate_kg} kg"
    cos.pune_in_cos(db, "plata", plata, f"Plată {suma} ({plata.anul_agricol}) — {plata.arendas.nume_complet}", user.username)
    db.delete(plata)
    db.commit()
    return reincarca(db, arendas_id)

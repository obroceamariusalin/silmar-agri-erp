from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

import models
import schemas
from database import get_db
from services import cos

router = APIRouter(prefix="/api/cos", tags=["coș de gunoi"])


@router.get("", response_model=list[schemas.CosResponse])
def lista(db: Session = Depends(get_db)):
    cos.curata_expirate(db)  # ce e mai vechi de 30 de zile se șterge definitiv
    return db.query(models.CosGunoi).order_by(models.CosGunoi.sters_la.desc()).all()


@router.post("/{intrare_id}/restaurare")
def restaureaza(intrare_id: int, db: Session = Depends(get_db)):
    intrare = db.get(models.CosGunoi, intrare_id)
    if not intrare:
        raise HTTPException(status_code=404, detail="Înregistrarea nu mai este în coș.")
    return cos.restaureaza(db, intrare)


@router.delete("/{intrare_id}")
def sterge_definitiv(intrare_id: int, db: Session = Depends(get_db)):
    intrare = db.get(models.CosGunoi, intrare_id)
    if not intrare:
        raise HTTPException(status_code=404, detail="Înregistrarea nu mai este în coș.")
    db.delete(intrare)
    db.commit()
    return {"mesaj": "Șters definitiv."}

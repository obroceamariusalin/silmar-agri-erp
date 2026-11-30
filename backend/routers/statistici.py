from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from database import get_db
from routers.common import query_arendasi
from services import statistici

router = APIRouter(prefix="/api/statistici", tags=["raport și comparație"])


@router.get("/sezon")
def sezon(an: int = Query(..., ge=2000, le=2100), db: Session = Depends(get_db)):
    return statistici.sezon(db, query_arendasi(db).all(), an)


@router.get("/comparatie")
def comparatie(a: int = Query(..., ge=2000, le=2100), b: int = Query(..., ge=2000, le=2100), db: Session = Depends(get_db)):
    return statistici.comparatie(db, query_arendasi(db).all(), a, b)

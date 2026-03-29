from fastapi import FastAPI, HTTPException
from t212_client import get_pies, get_pie, update_pie
from pydantic import BaseModel
from typing import List

app = FastAPI()

class Instrument(BaseModel):
    ticker: str
    weight: float

class UpdatePieRequest(BaseModel):
    name: str
    instruments: List[Instrument]

@app.get("/pies")
def list_pies():
    try:
        pies = get_pies()
        return pies
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    
@app.get("/pies/{pie_id}")
def get_single_pie(pie_id: int):
    try:
        pie = get_pie(pie_id)
        return pie
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/pies/{pie_id}")
def update_single_pie(pie_id: int, body:UpdatePieRequest):
    try:
        data = {
            "name": body.name,
            "instruments": [
                {"ticker": i.ticker, "weight": i.weight}
                for i in body.instruments
            ]
        }
        result = update_pie(pie_id, data)
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
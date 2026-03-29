from fastapi import FastAPI, HTTPException
from t212_client import get_pies, get_pie, update_pie
from pydantic import BaseModel
from typing import List
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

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
def update_single_pie(pie_id: int, body: UpdatePieRequest):
    try:
        total_weight = sum(i.weight for i in body.instruments)
        if round(total_weight, 2) != 1.0:
            raise HTTPException(
                status_code=400,
                detail=f"Weights must add up to 100%. Currently: {round(total_weight * 100, 2)}%"
            )
        data = {
            "name": body.name.strip() + ' ' if not body.name.endswith(' ') else body.name.strip(),
            "instrumentShares": {
                i.ticker: i.weight
                for i in body.instruments
            },
            "dividendCashAction": "REINVEST"
        }
        return update_pie(pie_id, data)
    except HTTPException:
        raise
    except Exception as e:
        print("ERROR:", e)  # add this
        raise HTTPException(status_code=500, detail=str(e))
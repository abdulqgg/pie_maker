import httpx
from dotenv import load_dotenv
import os
import base64

load_dotenv()

API_KEY = os.getenv("T212_API_KEY")
API_SECRET = os.getenv("T212_API_SECRET")

BASE_URL = "https://live.trading212.com/api/v0"

def make_auth_header():

    if not API_KEY:
        raise ValueError("T212_API_KEY is not set in enviroment variables")
    if not API_SECRET:
        raise ValueError("T212_API_SECRET is not set in enviroment variables")

    credentials = f"{API_KEY}:{API_SECRET}"
    encoded = base64.b64encode(credentials.encode("utf-8")).decode("utf-8")
    return {"Authorization": f"Basic {encoded}"}

def get_pies():
    try:
        response = httpx.get(f"{BASE_URL}/equity/pies", headers=make_auth_header(), timeout=10.0)
        print("Status code:", response.status_code)
        print("Raw response:", response.text)
        return response.json()
    except httpx.RequestError as e:
        print(f"Request failed: {e}")
    except httpx.HTTPStatusError as e:
        print(f"HTTP error: {e.response.status_code} - {e.response.text}")
    return None

def get_pie(pie_id:int):
    try:
        response = httpx.get(f"{BASE_URL}/equity/pies/{pie_id}", headers=make_auth_header(), timeout=10.0)
        print("Status code:", response.status_code)
        print("Raw response:", response.text)
        return response.json()
    except httpx.RequestError as e:
        print(f"Request failed: {e}")
    except httpx.HTTPStatusError as e:
        print(f"HTTP error: {e.response.status_code} - {e.response.text}")
    return None

def update_pie(pie_id:int, data:dict):
    try:
        response = httpx.get(f"{BASE_URL}/equity/pies/{pie_id}", headers=make_auth_header(), json=data)
        print("Status code:", response.status_code)
        print("Raw response:", response.text)
        return response.json()
    except httpx.RequestError as e:
        print(f"Request failed: {e}")
    except httpx.HTTPStatusError as e:
        print(f"HTTP error: {e.response.status_code} - {e.response.text}")
    return None

if __name__ == "__main__":
    pies = get_pies()
    print(pies)
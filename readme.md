# Pie Maker

## Demo screenshot

![Pie Maker demo](frontend/dummy-pie-screenshot.png)

## Backend setup

```bash
cd backend
python -m venv .venv

# Windows
.venv\Scripts\activate

# macOS / Linux
source .venv/bin/activate

pip install -r requirements.txt
```

Create a `.env` file in `backend/`

Run the backend:

```bash
uvicorn main:app --reload
```

The backend runs on `http://localhost:8000`.

## Frontend setup

Use Node `20` for the frontend.

```bash
cd frontend
npm install
npm run dev
```

The frontend runs on `http://localhost:5173`.

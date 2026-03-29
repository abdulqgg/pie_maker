#Setup

###backend/ setup:

    cd backend
    python -m venv .venv
    .venv\Scripts\activate  ---MAC-->  source .venv/bin/activate
    pip install -r requirements.txt

    Update .env with Trading212 key and secret

    Run server
    uvicorn main:app --reload

###frontend/ setup:

    cd frontend
    npm install
    npm run dev


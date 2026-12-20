# PhotoMind

Minimal local-first photo organizer foundation. The React app runs through Vite; the Python API uses FastAPI. Image analysis and upload/search features will be added in the next increments.

## Local setup

### Backend

From the repository root, create and activate a virtual environment, then install the Python packages:

```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```

Add your OpenAI API key to `backend/.env`. The key is read only by the backend and must not be placed in frontend files.

Start the API:

```powershell
uvicorn main:app --reload
```

The API health endpoint is `http://localhost:8000/api/health`; interactive API docs are at `http://localhost:8000/docs`.

### Frontend

In a second terminal, from the repository root:

```powershell
cd frontend
npm install
npm run dev
```

Open the URL Vite prints (usually `http://localhost:5173`).


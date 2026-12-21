# PhotoMind

PhotoMind: a camera-first personal photo library with Snap-style memories and streaks, and similarily Pinterest Themed.

In-browser camera with a flash, flying-polaroid, and "Memory collected" animation
Private per-visitor libraries with no login, plus file limits and 24-hour auto-delete
Natural-language search (OpenAI) with a plain-text fallback
Daily Duel: a daily theme, head-to-head matchups, community voting, and win streaks
Stack: React + Vite, FastAPI, SQLite

## Run locally

### Backend

From the project root, activate the backend virtual environment and install the current backend requirements if needed:

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --reload
```

The API runs at `http://localhost:8000`. Its health endpoint is `http://localhost:8000/api/health` and the interactive docs are at `http://localhost:8000/docs`.

### Frontend

In a second terminal:

```powershell
cd frontend
npm.cmd install
npm.cmd run dev
```

Open `http://localhost:5173`. Choose **Upload photos** and select one or more image files. The gallery reloads from the API after upload. If there are no uploaded photos yet, the sample gallery is shown. Uploaded photos persist locally in the backend folder.


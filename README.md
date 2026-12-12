# FeedbackQR

Create feedback forms, share them as QR codes, collect customer reviews, get AI sentiment
analysis, and watch the results on an analytics dashboard.

- **Backend:** FastAPI, SQLAlchemy, Alembic, PostgreSQL
- **Frontend:** React, TypeScript, Vite, Tailwind + shadcn/ui
- **Auth:** email/password and Google OAuth (optional). The refresh token lives in an httpOnly cookie.
- **AI:** Anthropic Claude for sentiment (optional). Each form has a switch to turn AI analysis off.

## Run it with Docker (recommended)

Requires Docker Desktop.

```bash
cp .env.example .env
```

Edit `.env` and set at least:

| Variable | What to put |
|----------|-------------|
| `POSTGRES_PASSWORD` | any strong password |
| `SECRET_KEY` | 32+ random characters: `python -c "import secrets; print(secrets.token_urlsafe(48))"` |

Then start everything:

```bash
docker compose up -d --build
```

Open **http://localhost:3000**, go to `/register` and create an account. Passwords need at
least 15 characters.

The API is only reachable through the frontend (nginx proxies `/api/v1`). Migrations run
automatically when the backend starts.

Stop it, and delete the database volume, with:

```bash
docker compose down -v
```

### Optional features

Both are off when the variables are empty. The app still works without them.

- **AI sentiment:** set `ANTHROPIC_API_KEY`. Review text is then sent to the Anthropic API.
  Without a key, "Analyze" shows "unavailable" and rating/NPS-only responses are still summarized.
- **Password reset emails:** set `SMTP_HOST` and `SMTP_FROM` (plus `SMTP_USERNAME`/`SMTP_PASSWORD` if
  your provider needs a login; port 587 = STARTTLS, 465 = TLS). Without them "Forgot password" still
  shows the same confirmation but no email is sent. The link goes to `FRONTEND_URL`, works once and
  expires after 30 minutes; resetting signs the account out everywhere.
- **Google sign-in:** set both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` from a Google Cloud
  OAuth client. The redirect URI is built from `FRONTEND_URL`.

## Develop with hot reload

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

This runs the Vite dev server on http://localhost:3000 and the API on http://localhost:8000
with auto-reload. Set `VITE_API_URL=http://localhost:8000` in `.env` for this mode.

### Without Docker

```bash
# Backend (needs a running PostgreSQL; set DATABASE_URL in .env)
cd backend
pip install -r requirements.txt
alembic upgrade head
uvicorn app.main:app --reload

# Frontend
cd frontend
npm install
npm run dev
```

## Checks

```bash
# Backend
cd backend
ruff check app tests alembic
mypy app
pytest

# Frontend
cd frontend
npm run lint
npm run type-check
npm test
npm run build
```

## Notes before using it for real

- Set `ENVIRONMENT=production`: the backend then refuses to start with a placeholder or short `SECRET_KEY`.
- Serve it over HTTPS. The refresh cookie is `Secure` in production, and the app has no CSP or HSTS headers of its own.
- Add a privacy notice. The public form tells customers their written answers may be analyzed by AI, but you still need your own policy.
- Configure SMTP, or nobody can recover a forgotten password.

## Project layout

```
backend/    FastAPI app, Alembic migrations, tests
frontend/   React app, tests, nginx config
PRPs/       Product blueprint and API contract
agents/ skills/ .claude/   AI-assisted build workflow (see CLAUDE.md)
```

# PRP: FeedbackQR

> Implementation blueprint for parallel agent execution

---

## METADATA

| Field | Value |
|-------|-------|
| **Product** | FeedbackQR (working name) |
| **Type** | SaaS |
| **Version** | 1.0 |
| **Created** | 2026-12-12 |
| **Complexity** | Medium |

---

## PRODUCT OVERVIEW

**Description:** Businesses build feedback forms, share them through QR codes, collect customer reviews, and get AI sentiment analysis plus an analytics dashboard.

**Value Proposition:** Turn walk-in and on-site customer feedback (tables, rooms, counters, receipts) into structured, analyzed insight without reading every review.

**MVP Scope:**
- [ ] User registration and login (email/password + Google)
- [ ] Create, edit and publish feedback forms
- [ ] QR code and public link for each form
- [ ] Public review submission, no login needed
- [ ] AI sentiment analysis per response
- [ ] Analytics dashboard

---

## TECH STACK

| Layer | Technology | Skill Reference |
|-------|------------|-----------------|
| Backend | FastAPI + Python 3.11+ | skills/BACKEND.md |
| Frontend | React + TypeScript + Vite | skills/FRONTEND.md |
| Database | PostgreSQL + SQLAlchemy + Alembic | skills/DATABASE.md |
| Auth | JWT + Argon2 (pwdlib) + Google OAuth | skills/BACKEND.md |
| UI | Tailwind + shadcn/ui + Framer Motion | skills/FRONTEND.md |
| QR codes | `qrcode[pil]` + `segno` (SVG) on backend | skills/BACKEND.md |
| AI | Anthropic Claude API (`anthropic` SDK, Haiku-class model for classification) | skills/BACKEND.md |
| Charts | Recharts | skills/FRONTEND.md |
| Testing | pytest + Vitest + RTL | skills/TESTING.md |
| Deployment | Docker + GitHub Actions | skills/DEPLOYMENT.md |

---

## DATABASE MODELS

| Model | Key fields | Relationships |
|-------|-----------|---------------|
| **User** | id, email, hashed_password (nullable), full_name, is_active, is_verified, role, google_id, avatar_url, created_at | has many Form |
| **RefreshToken** | id, user_id (FK), token_hash, expires_at, revoked | belongs to User |
| **Form** | id, owner_id (FK), title, description, slug (unique, indexed), status (draft/published/closed), created_at, updated_at | has many Question, Response |
| **Question** | id, form_id (FK, cascade), type (rating/text/choice/nps), label, required, options (JSON), position | belongs to Form |
| **Response** | id, form_id (FK, cascade), submitted_at, respondent_meta (JSON, optional), sentiment_label, sentiment_score, sentiment_summary, themes (JSON), analyzed_at | has many Answer |
| **Answer** | id, response_id (FK, cascade), question_id (FK), value (text/JSON) | belongs to Response, Question |

**Indexes:** `forms(owner_id, status)`, `forms(slug)`, `responses(form_id, submitted_at)`, `responses(form_id, sentiment_label)`, `refresh_tokens(token_hash)`.

---

## MODULES

### Module 1: Authentication
**Agents:** DATABASE-AGENT + BACKEND-AGENT + FRONTEND-AGENT

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | /api/v1/auth/register | Create account |
| POST | /api/v1/auth/login | Get access + refresh tokens |
| POST | /api/v1/auth/refresh | Rotate refresh token |
| GET | /api/v1/auth/me | Current user |
| GET | /api/v1/auth/google | Start Google OAuth |
| GET | /api/v1/auth/google/callback | Finish OAuth, issue tokens |

| Route | Page | Components |
|-------|------|------------|
| /login | LoginPage | LoginForm, GradientButton, MeshBackground |
| /register | RegisterPage | RegisterForm, MeshBackground |
| /auth/callback | AuthCallbackPage | token handoff |
| /profile | ProfilePage | GlassCard |

### Module 2: Feedback Forms
**Agents:** BACKEND-AGENT + FRONTEND-AGENT

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | /api/v1/forms | List my forms |
| POST | /api/v1/forms | Create form with questions |
| GET | /api/v1/forms/{id} | Get one |
| PUT | /api/v1/forms/{id} | Update form and questions |
| DELETE | /api/v1/forms/{id} | Delete |
| PATCH | /api/v1/forms/{id}/status | Publish / close |

| Route | Page | Components |
|-------|------|------------|
| /forms | FormsListPage | AnimatedList, GlassCard |
| /forms/new | FormBuilderPage | QuestionEditor, AnimatedInput |
| /forms/:id/edit | FormBuilderPage | QuestionEditor |

### Module 3: QR Sharing
**Agents:** BACKEND-AGENT + FRONTEND-AGENT

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | /api/v1/forms/{id}/qr | QR image (`format=png|svg`, `size`) pointing to `{FRONTEND_URL}/f/{slug}` |

| Route | Page | Components |
|-------|------|------------|
| /forms/:id/share | SharePage | QrPreview, CopyLinkButton, download PNG/SVG |

### Module 4: Review Collection
**Agents:** DATABASE-AGENT + BACKEND-AGENT + FRONTEND-AGENT

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | /api/v1/public/forms/{slug} | Published form definition (no auth) |
| POST | /api/v1/public/forms/{slug}/responses | Submit review (no auth, rate limited) |
| GET | /api/v1/forms/{id}/responses | List responses (owner, paginated, filter by sentiment) |
| GET | /api/v1/responses/{id} | Response detail |
| DELETE | /api/v1/responses/{id} | Delete response |

| Route | Page | Components |
|-------|------|------------|
| /f/:slug | PublicFormPage | DynamicForm, RatingInput, GradientButton |
| /forms/:id/responses | ResponsesPage | AnimatedList, SentimentBadge, filters |

### Module 5: AI Sentiment Analysis
**Agents:** BACKEND-AGENT (+ FRONTEND-AGENT for badges)

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | /api/v1/responses/{id}/analyze | (Re)analyze one response |
| POST | /api/v1/forms/{id}/analyze-pending | Analyze all unanalyzed responses |

Behavior:
- On submit, a FastAPI `BackgroundTask` calls `sentiment_service.analyze(response)`.
- Input: the free-text and rating answers. Output (strict JSON): `label` (positive|neutral|negative), `score` (-1..1), `summary` (one line), `themes` (up to 5 short tags).
- Validate the model output with a Pydantic schema. On failure, retry once, then leave `analyzed_at` null so `analyze-pending` can retry.
- Responses with no free text derive sentiment from the rating (no API call).
- Treat customer text as untrusted data in the prompt, never as instructions.
- `ANTHROPIC_API_KEY` from env only. Mock the client in tests.

### Module 6: Analytics Dashboard
**Agents:** BACKEND-AGENT + FRONTEND-AGENT

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | /api/v1/analytics/overview | Totals across my forms: forms, responses, avg rating, sentiment split |
| GET | /api/v1/forms/{id}/analytics | Per form: volume over time, avg rating per question, sentiment distribution and trend, top themes |

| Route | Page | Components |
|-------|------|------------|
| /dashboard | DashboardPage | StatCard, SentimentDonut, ResponsesLineChart |
| /forms/:id/analytics | FormAnalyticsPage | charts, ThemeList, recent negative responses |

Aggregate in SQL (`GROUP BY` date and label), never in Python loops.

---

## PHASE EXECUTION PLAN

**Phase 1: Foundation (4 agents in parallel)**
- DATABASE-AGENT: all 6 models, `database.py`, first Alembic migration
- BACKEND-AGENT: `main.py`, `config.py` (incl. `ALLOWED_ORIGINS`), exceptions and handlers, project structure
- FRONTEND-AGENT: Vite + Tailwind + shadcn setup, folders, base animated components (see `skills/FRONTEND.md`)
- DEVOPS-AGENT: Dockerfiles, `docker-compose.yml` (api, web, postgres), CI, `.env.example`

**Validation Gate 1:** `pip install -r requirements.txt`, `alembic upgrade head`, `npm install`, `docker-compose config`

**Phase 2: Modules (backend + frontend in parallel per module)**
- Auth: JWT, refresh rotation, Google OAuth + Login/Register pages
- Forms + QR Sharing: CRUD, QR endpoint + builder and share pages
- Review Collection: public endpoints + public form page and responses list
- AI Sentiment: service, background task, analyze endpoints (starts after Review Collection endpoints exist)
- Analytics: aggregation endpoints + dashboard (starts after sentiment fields exist)

**Validation Gate 2:** `ruff check backend/`, `mypy backend/app`, `npm run lint`, `npm run type-check`

**Phase 3: Quality (3 agents in parallel)**
- TEST-AGENT: pytest + Vitest, 80%+ coverage
- REVIEW-AGENT: security audit and performance review
- RESEARCH-AGENT: validate sentiment prompt quality on sample reviews

**Final Validation:** full test suite, docker build, health checks

---

## SECURITY AND QUALITY NOTES

- Public submit endpoint: rate limit per IP and per form, max answer length, honeypot field, reject closed/draft forms.
- Owner-only access checks on every `/forms/{id}` and `/responses/{id}` route (return 404, not 403, for other users' resources).
- Never return `hashed_password` or `token_hash`: use response schemas with `response_model`.
- Refresh tokens: store hashed, rotate on use, check the `type` claim.
- OAuth: verify `state` parameter. Keep tokens out of URLs where possible.
- Use one sentiment model call per response and cap input length to control cost.

**Known gaps in the skill files the agents must correct (do not copy as-is):**
- `skills/BACKEND.md` has no `/auth/refresh`, no `ALLOWED_ORIGINS` in settings, and returns raw `User` objects from `register` and `me`.
- `skills/DATABASE.md`: `Tag.posts` references a missing `Post.tags`. Use `from sqlalchemy.orm import declarative_base`. Add `updated_at` server default.
- `skills/FRONTEND.md`: `any` in `useCreateItem` violates `CLAUDE.md`; `TextReveal` is required but undefined; the 401 interceptor needs error handling.
- `skills/TESTING.md`: `NotFoundError` test conflicts with the router pattern. Align the two.
- Agents `devops`, `test`, `review` and `research` are named in the plan but have no files in `agents/`. Their instructions come from this PRP and the matching skills.

---

## VALIDATION GATES

| Gate | Commands |
|------|----------|
| 1 | `alembic upgrade head`, `npm install`, `docker-compose config` |
| 2 | `ruff check backend/`, `npm run type-check` |
| 3 | `pytest --cov --cov-fail-under=80`, `npm test` |
| Final | `docker-compose up -d`, `curl localhost:8000/health` |

---

## ENVIRONMENT VARIABLES

```env
DATABASE_URL=postgresql://user:password@localhost:5432/feedbackqr
SECRET_KEY=your-secret-key
ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=30
REFRESH_TOKEN_EXPIRE_DAYS=7
GOOGLE_CLIENT_ID=your-client-id
GOOGLE_CLIENT_SECRET=your-secret
ANTHROPIC_API_KEY=your-anthropic-key
SENTIMENT_MODEL=claude-haiku-5-5
ALLOWED_ORIGINS=["http://localhost:3000"]
FRONTEND_URL=http://localhost:3000
VITE_API_URL=http://localhost:8000
```

---

## NEXT STEP

Execute with parallel agents:
/execute-prp PRPs/feedbackqr-prp.md

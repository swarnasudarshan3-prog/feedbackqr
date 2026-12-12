# INITIAL.md - FeedbackQR Product Definition

> Create feedback forms, share them via QR codes, collect customer reviews, and understand them with AI sentiment analysis.

---

## PRODUCT

**Name:** FeedbackQR (working name, change freely)

**Description:** Businesses build feedback forms, share them through QR codes, collect customer reviews, and get AI-powered sentiment analysis plus an analytics dashboard.

**Type:** SaaS

---

## TECH STACK

| Layer | Choice |
|-------|--------|
| Backend | FastAPI + Python 3.11+ |
| Frontend | React + TypeScript + Vite |
| Database | PostgreSQL |
| Auth | JWT + Google OAuth (Email/Password + Google) |
| UI | Tailwind + shadcn/ui + Framer Motion |
| Payments | None (not selected) |
| AI | Anthropic Claude API (sentiment analysis) |

---

## MODULES

### Module 1: Authentication (Built-in)
**Models:** User, RefreshToken
**Endpoints:** POST /auth/register, /auth/login, /auth/refresh; GET /auth/me, /auth/google, /auth/google/callback
**Pages:** /login, /register, /auth/callback, /profile

### Module 2: Feedback Forms
Create, edit, publish and delete feedback forms with rating, text, choice and NPS questions.
**Models:** Form (title, description, slug, status, owner), Question (form_id, type, label, required, options, position)
**Endpoints:** GET/POST /forms, GET/PUT/DELETE /forms/{id}, PATCH /forms/{id}/status
**Pages:** /forms, /forms/new, /forms/{id}/edit

### Module 3: QR Sharing
**Endpoints:** GET /forms/{id}/qr?format=png|svg
**Pages:** /forms/{id}/share (QR preview, download, copy link)

### Module 4: Review Collection
Public, no-login form submission by customers.
**Models:** Response (form_id, submitted_at, sentiment fields), Answer (response_id, question_id, value)
**Endpoints:** GET /public/forms/{slug}; POST /public/forms/{slug}/responses; GET /forms/{id}/responses; GET/DELETE /responses/{id}
**Pages:** /f/{slug} (public form), /forms/{id}/responses

### Module 5: AI Sentiment Analysis
Each response is classified (positive / neutral / negative), scored, and given a one-line summary and themes.
**Endpoints:** POST /responses/{id}/analyze; POST /forms/{id}/analyze-pending

### Module 6: Analytics Dashboard
**Endpoints:** GET /analytics/overview; GET /forms/{id}/analytics
**Pages:** /dashboard, /forms/{id}/analytics

---

## MVP SCOPE

Must Have:
- [x] User registration/login
- [ ] Create and publish feedback forms
- [ ] QR code share (PNG/SVG) and public form link
- [ ] Collect customer responses without login
- [ ] AI sentiment analysis per response
- [ ] Analytics dashboard (volume, avg rating, sentiment split, trend)

---

## ACCEPTANCE CRITERIA

- [ ] Users can register and login (email/password and Google)
- [ ] Users can CRUD their forms and view their responses
- [ ] Scanning the QR code opens the public form and submits a response
- [ ] Every response gets a sentiment label, score and summary
- [ ] Dashboard shows sentiment distribution and trends
- [ ] 80%+ test coverage
- [ ] Docker builds successfully

---

## RUN

```bash
/generate-prp INITIAL.md
/execute-prp PRPs/feedbackqr-prp.md
```

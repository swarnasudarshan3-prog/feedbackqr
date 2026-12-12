# FeedbackQR API Contract (authoritative for Phase 2)

Backend and frontend agents work in parallel from THIS file. Do not deviate. If something is
missing or impossible, note it in your final report instead of inventing a different shape.
All paths below are relative to `/api/v1`. JSON is snake_case. Timestamps are ISO-8601 UTC strings.

## Conventions
- Error body (already handled by `app/exceptions.py`): `{"error": {"code": str, "message": str}}`.
  Services raise `AppException` subclasses (NotFoundError, ConflictError, UnauthorizedError, ForbiddenError), not HTTPException.
- Other users' resources return **404** (never 403).
- Paginated: query `page` (default 1), `page_size` (default 20, max 100) -> `{"items": [...], "total": int, "page": int, "page_size": int}`.
- Never return `hashed_password`, `token_hash`, or raw ORM objects: always a response schema.
- Auth header: `Authorization: Bearer <access_token>`.

## Shared shapes
```
UserOut      {id, email, full_name|null, is_active, is_verified, role: "admin"|"user", avatar_url|null, created_at}
Token        {access_token, token_type: "bearer"}   (NO refresh_token in any body: it is an httpOnly cookie)
QuestionOut  {id, type: "rating"|"text"|"choice"|"nps", label, required, options: string[]|null, position}
QuestionIn   {id?: int, type, label (1..300), required: bool, options?: string[] (required, >=2 items, for type "choice"), position?: int}
FormOut      {id, title, description|null, slug, status: "draft"|"published"|"closed", ai_analysis_enabled: bool, questions: QuestionOut[], response_count: int, created_at, updated_at|null}
AnswerOut    {question_id, question_label, question_type, value: string|number|string[]}
SentimentOut {label: "positive"|"neutral"|"negative", score: number (-1..1), summary: string|null, themes: string[], analyzed_at}
ResponseOut  {id, form_id, submitted_at, answers: AnswerOut[], sentiment: SentimentOut|null}
```
Answer values: rating = int 1..5, nps = int 0..10, choice = one string from `options`, text = string (max 2000 chars).
Stored in `answers.value` as JSON-encoded text; serialized back to the native type in `AnswerOut.value`.

## Auth (owner: Auth module)
| Method | Path | Body / query | Response |
|---|---|---|---|
| POST | /auth/register | `{email, password (15..128 characters, no composition rules, no NUL), full_name?}` | 201 `UserOut`; 409 if email exists; 422 if the password is shorter than 15 or longer than 128 characters (message contains "at least 15 characters"). Passwords are hashed with Argon2id (pwdlib). Login does NOT enforce the minimum |
| POST | /auth/login | form-data `username` (email), `password` | `Token` + `Set-Cookie: refresh_token` (see Refresh cookie below); 401 on bad credentials or Google-only account |
| POST | /auth/refresh | no body; reads the `refresh_token` cookie; requires CSRF header (below) | `Token` + rotated `Set-Cookie: refresh_token` (atomic rotation: old refresh token revoked via a single conditional UPDATE and stamped `rotated_at`; only its hash is stored). 401 code `invalid_token` if the cookie is missing/empty; 401 if invalid/expired/revoked or token `type` != "refresh", and the response ALSO clears the cookie (`Max-Age=0`). Presenting an already-rotated token: within 10 s of rotation (`REFRESH_REUSE_GRACE_SECONDS`) -> 401 code `refresh_token_rotated`, message "Token was already refreshed", family NOT revoked and the cookie is NOT touched (second tab: just retry/re-read, the newer cookie is already in the browser); older -> treated as theft, user's whole refresh family revoked, 401 code `invalid_token`, cookie cleared |
| POST | /auth/logout | no body; reads the `refresh_token` cookie; requires CSRF header (below) | always 204 and always clears the cookie (even with no/garbage cookie); revokes the token if it is valid |
| POST | /auth/forgot-password | `{email}`; rate limit 5/min per IP; no cookie, no CSRF header | always `202 {"message"}` with the same text whether or not the account exists. If it exists and is active (and no link was sent in the last 60 s) a single-use link `<FRONTEND_URL>/reset-password#token=<token>` is emailed (token in the URL fragment); a newer link supersedes older ones; links expire after `PASSWORD_RESET_EXPIRE_MINUTES` (30). Without SMTP configured nothing is sent but the answer is unchanged |
| POST | /auth/reset-password | `{token, password}` (password 15..128 chars, same rules as register); rate limit 10/min per IP | `204` and clears any refresh cookie. Sets the new password, marks the account verified, spends the token and revokes **every** refresh token of the account (sign out everywhere). Unknown/used/expired token or disabled account -> `400 invalid_reset_token`; a password that fails validation -> `422` without spending the token |
| GET | /auth/me | - | `UserOut` |
| GET | /auth/google | `?nonce=&code_challenge=` (both required; `nonce` 32..128 chars `[A-Za-z0-9_-]`, `code_challenge` 43..128 chars `[A-Za-z0-9_-]`, PKCE S256; 422 if missing/malformed) | `{"url": "<google consent url>"}`; includes signed `state` (JWT, type "oauth_state", 10 min, carries `nonce` and `jti`) plus `code_challenge` and `code_challenge_method=S256`. The client keeps `nonce` and the PKCE `code_verifier` in its own browser storage |
| GET | /auth/google/callback | `?code=&state=&nonce=&code_verifier=` (all four required; `code_verifier` 43..128 chars `[A-Za-z0-9._~-]`; 422 if missing/malformed) | `Token` + `Set-Cookie: refresh_token`. Verifies state (signature/type/expiry/iss/aud; failure 401), compares `state.nonce` to `nonce` in constant time (mismatch -> 400 code `invalid_state`), sends `code_verifier` in the token exchange; creates or links user by `google_id`/email, sets is_verified. Google `redirect_uri` = `{FRONTEND_URL}/auth/callback` |

**Refresh cookie** (set on login, refresh and google callback): name `refresh_token`, `HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth`, `Max-Age` = `REFRESH_TOKEN_EXPIRE_DAYS` in seconds, `Secure` per `REFRESH_COOKIE_SECURE` (`auto` = Secure unless `ENVIRONMENT` is development/test; `true`/`false` override). Cleared with the same Path/flags and `Max-Age=0`. The browser client must send `withCredentials: true` (fetch `credentials: "include"`) on `/auth/login`, `/auth/refresh`, `/auth/logout` and `/auth/google/callback`; JavaScript can never read the refresh token, keep only the access token in memory.

**CSRF defence** for `/auth/refresh` and `/auth/logout`: the request must carry `X-Requested-With: FeedbackQR`, and if an `Origin` header is present it must match one of `ALLOWED_ORIGINS` or the origin of `FRONTEND_URL` (scheme+host+port, trailing slash ignored). Violation -> 403 `{"error": {"code": "csrf_failed", "message": "Request rejected"}}` (cookie untouched). CORS allows credentials for the explicit origin list only (never `*`) and allows the `X-Requested-With`, `Authorization`, `Content-Type`, `Accept` headers.


`get_current_user` lives in `app/dependencies.py` and returns the `User` ORM object (401 if token invalid, not an access token, or user inactive). All other modules import it from there.

## Forms (owner: Forms module)
| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | /forms | `page, page_size, status?` | Paginated `FormOut` (own forms, newest first) |
| POST | /forms | `{title (1..200), description?, questions: QuestionIn[], ai_analysis_enabled?: bool (strict JSON boolean, strings rejected with 422; default true on create)}` | 201 `FormOut`, status "draft", unique slug (slugified title + random suffix) |
| GET | /forms/{id} | - | `FormOut` |
| PUT | /forms/{id} | same as POST; omitting (or null) `ai_analysis_enabled` keeps the stored value | `FormOut` (includes `ai_analysis_enabled`); replaces questions (match by `id`, new ones created, omitted ones deleted). If the form already has responses: deleting a question or changing a question's `type` -> 409. Saving a **published** form with `questions: []` -> 409 `form_needs_questions` ("A published form needs at least one question. Unpublish it first."); draft/closed forms may be empty |
| DELETE | /forms/{id} | - | 204 |
| PATCH | /forms/{id}/status | `{status: "draft"\|"published"\|"closed"}` | `FormOut`; publishing needs >= 1 question (else 409) |
| GET | /forms/{id}/qr | `format=png\|svg` (default png), `size=128..1024` (default 512) | image bytes, `Content-Type` image/png or image/svg+xml; encodes `{FRONTEND_URL}/f/{slug}`; auth required |

Shared helper (exists): `app/services/form_service.py::get_owned_form(db, form_id, user_id) -> Form` (raises NotFoundError). Every owner route must use it.

## Review collection (owner: Reviews module)
| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | /public/forms/{slug} | - | `{title, description|null, slug, ai_analysis_enabled: bool, questions: QuestionOut[]}` (`ai_analysis_enabled=false` means customer text is never sent to the AI model for this form); 404 unless published, **410** (code `form_closed`) if closed. No auth |
| POST | /public/forms/{slug}/responses | `{answers: [{question_id, value}], website?: string}` | 201 `{"id": int, "message": "Thank you for your feedback"}`. No auth. Rate limits via `@limiter.limit` (endpoint takes `request: Request`): 10/minute per IP **and** 120/hour per form (keyed by slug; honeypot hits count). Body over 32 KiB -> **413** `payload_too_large` (Content-Length checked first; chunked bodies are capped while streamed); more than 100 `answers` -> 422 |
| GET | /forms/{id}/responses | `page, page_size, sentiment?=positive\|neutral\|negative\|unanalyzed` | Paginated `ResponseOut` (newest first) |
| GET | /responses/{id} | - | `ResponseOut` (owner only, via the response's form) |
| DELETE | /responses/{id} | - | 204 |

Submit validation (422 with field details): required questions answered, no unknown or duplicate question ids, type rules above,
choice value in `options`. Honeypot: if `website` is non-empty, return the normal 201 but store nothing.
With `ai_analysis_enabled=false` the submit endpoint is unchanged (response stored) but the background task never sends text to the model (read in the same short session, so toggling applies immediately).
After storing, schedule `sentiment_service.analyze_response_task(response.id)` with FastAPI `BackgroundTasks`.

## Sentiment (owner: Sentiment module)
| Method | Path | Response |
|---|---|---|
| POST | /responses/{id}/analyze | `ResponseOut` (analyzed synchronously, overwrites previous result). **429** `analysis_quota_exceeded` ("Daily analysis limit reached. Try again tomorrow.") once the owner's `ANALYSIS_DAILY_CAP_PER_USER` (default 500 model calls per UTC day) is used up; rating/NPS-only derivations do not count. **409** `ai_analysis_disabled` ("AI analysis is turned off for this form.") when the form's `ai_analysis_enabled` is false and the response has a text answer (needs the model); no quota used, no model call. Rating/NPS-only responses on such a form are still derived locally (200) |
| POST | /forms/{id}/analyze-pending | **202** `{"queued": int, "remaining": int}`. Returns immediately; the oldest `queued` (max 50) analyzable responses (choice-only responses excluded) are processed in a background task. When the form has `ai_analysis_enabled=false`, responses with a text answer are excluded from `queued` and `remaining` (rating/NPS-only ones still count and are derived locally); nothing analysable -> `{"queued":0,"remaining":0}`, never 503 for that form. `remaining` = analyzable unanalyzed responses left after this batch. `queued: 0` starts nothing. **409** `analysis_in_progress` if a batch for this form is running; **503** `sentiment_unavailable` if a queued response has free text and no usable API key. Stops early (silently) when the daily quota is exhausted |

Service interface (stub exists, Sentiment module implements): `app/services/sentiment_service.py::analyze_response_task(response_id: int) -> None`
(opens its own DB session, never raises; failures are logged and leave `analyzed_at` null).
Rules: model from `settings.SENTIMENT_MODEL`; customer text is untrusted data, never instructions; strict JSON output validated by Pydantic,
one retry; rating-only responses derive sentiment from the rating (no API call); cap input length; `ANTHROPIC_API_KEY` empty -> skip with a warning log.

## Analytics (owner: Analytics module)
| Method | Path | Response |
|---|---|---|
| GET | /analytics/overview | `{total_forms, total_responses, avg_rating: number|null, sentiment: {positive, neutral, negative, unanalyzed}, responses_last_30_days: [{date: "YYYY-MM-DD", count}]}` |
| GET | /forms/{id}/analytics?days=30 (1..365) | `{form_id, total_responses, avg_rating|null, sentiment_distribution: {positive, neutral, negative, unanalyzed}, volume: [{date, count}], sentiment_trend: [{date, positive, neutral, negative}], questions: [{question_id, label, type, avg: number|null, distribution: {"<value>": count}}], top_themes: [{theme, count}], recent_negative: ResponseOut[] (max 5)}` |

Aggregate in SQL (GROUP BY), fill missing dates with zeros in the service layer, scope everything to the current user's forms.

## Frontend routes and ownership
Protected (need login): /dashboard, /profile, /forms, /forms/new, /forms/:id/edit, /forms/:id/share, /forms/:id/responses, /forms/:id/analytics.
Public: /login, /register, /auth/callback, /f/:slug.
Only the Auth frontend agent edits `src/App.tsx`. Each agent replaces its own placeholder page files in place.
Do NOT edit `src/types/index.ts`: put your types in `src/types/<module>.ts` (the orchestrator reconciles index.ts afterwards).
Google login flow: LoginPage button -> `GET /auth/google` -> `window.location = url`; `/auth/callback` reads `code` and `state`, calls `GET /auth/google/callback`, stores tokens with `setTokens`, redirects to /dashboard.
QR image: fetch with axios `responseType: "blob"` (the endpoint needs the auth header) and show via an object URL (revoke it on cleanup).

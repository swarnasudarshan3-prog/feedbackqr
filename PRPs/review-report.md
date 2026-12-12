# FeedbackQR Independent Review Report

Reviewer: REVIEW-AGENT (read-only). Scope: backend/app/**, alembic, docker/compose, nginx, CI, .env.example, frontend/src/** (tests only for coverage gaps).
Method: full read of the files above plus runnable reproductions against an in-memory/temp SQLite DB (scripts: `C:\Users\Mohan Ramalingam\AppData\Local\Temp\claude\s\536098540727\scratchpad\repro.py` and `race.py`; no network, no real data). Items are labelled **PROVEN** (reproduced), **CODE-VERIFIED** (read and traced, not executed) or **UNPROVEN** (reasoned only).

## Summary

| Severity | Count |
|---|---|
| CRITICAL | 0 |
| HIGH | 3 |
| MEDIUM | 11 |
| LOW | 13 |
| INFO | 4 |

Tooling: `ruff check app` passes. `oxlint` reports only react-refresh warnings (ui/*.tsx, test-utils). No `print()`, `console.*`, `any`, `dangerouslySetInnerHTML`, raw SQL or hardcoded secrets found.

---

## HIGH

### H-01 Pre-registration account takeover via Google email linking (PROVEN)
- Category: Authentication / account linking
- File: `backend/app/services/auth_service.py:37-50` (register, no email verification), `:123-142` (google_login links by email, sets `is_verified=True`, keeps `hashed_password`)
- Problem: Anyone can register `victim@x.com` with a password they choose (no verification, `is_verified=False`). When the real owner later does "Continue with Google", `google_login` finds the user by email, writes `google_id`, flips `is_verified=True` and leaves the attacker's password hash in place.
- Exploit (repro R1): attacker registers victim email with `AttackerKnows1`; victim signs in with Google; output: `after google login: is_verified=True google_id=g-victim attacker password still set=True`, then `attacker logs in with pre-set password AFTER victim linked Google -> 200`. The attacker keeps permanent access to the victim's forms and responses (customer feedback).
- Fix: when linking an existing local account by email, require that the account was email-verified, otherwise discard the unverified credential:
  ```python
  user = get_user_by_email(db, profile.email)
  if user is not None and user.google_id is None:
      if not user.is_verified:
          user.hashed_password = None          # kill attacker-set password
          _revoke_all_for_user(db, user.id)    # kill attacker sessions
  ```
  Better: add email verification for password signups (emailed one-time token) and only link verified accounts; show "sign in with your password, then connect Google" for verified password accounts.

### H-02 Placeholder / weak SECRET_KEY and DB password accepted silently; no startup guard (PROVEN)
- Category: Secrets and config
- Files: `.env.example:3-12` (`POSTGRES_PASSWORD=change-me`, `SECRET_KEY=change-me-to-a-long-random-string`), `docker-compose.yml:6-7,23` (only `:?` non-empty check), `backend/app/config.py:15-16` (no validator)
- Problem: Copying `.env.example` to `.env` (the documented step) yields a working deployment signed with a publicly known key. Compose `${SECRET_KEY:?}` only rejects an empty value.
- Exploit (repro R3): token forged with the `.env.example` key for `sub=1`, `type=access` returned `200` on `/auth/me`. Full authentication bypass for any user id (including the first admin).
- Fix (config.py):
  ```python
  @field_validator("SECRET_KEY")
  @classmethod
  def _strong_key(cls, v: str) -> str:
      if len(v) < 32 or v.lower().startswith("change-me") or v in {"your-secret-key"}:
          raise ValueError("SECRET_KEY must be >=32 random chars (python -c 'import secrets;print(secrets.token_urlsafe(48))')")
      return v
  ```
  Also reject `POSTGRES_PASSWORD` equal to `change-me` in compose entrypoint or a startup check, and remove the literal placeholder from `.env.example` (leave it blank so compose `:?` fails).

### H-03 Rate-limit key breaks behind the shipped nginx proxy (shared bucket) and is spoofable if "fixed" naively (PROVEN for key behaviour; topology CODE-VERIFIED)
- Category: Abuse / availability
- Files: `backend/app/rate_limit.py:7` (`get_remote_address` = `request.client.host`), `frontend/nginx.conf:28-36` (`/api/` proxy), `backend/Dockerfile:47` (uvicorn without `--proxy-headers/--forwarded-allow-ips`), `docker-compose.yml:37-38` (port 8000 published)
- Problem: Through nginx, every client arrives from the nginx container IP. uvicorn trusts `X-Forwarded-For` only from 127.0.0.1 by default, so `request.client.host` is the proxy for all users. Limits `10/min` on login, register and public submit (`routers/auth.py:19,25`, `routers/public.py:34`) become one global bucket.
- Exploit: repro R7: 12 logins each with a distinct `X-Forwarded-For` -> `[401 x10, 429, 429]` (header correctly ignored, so no spoof bypass in direct mode). With the proxy topology one attacker script sending 10 requests/min makes login, registration and **every customer's feedback submission** return 429 for all users (self-inflicted DoS also at ~10 real submissions/min across all tenants). The obvious "fix" (`--forwarded-allow-ips '*'`) while port 8000 stays published lets anyone spoof `X-Forwarded-For` and bypass all limits.
- Fix: choose one topology and make it consistent:
  1. Do not publish `8000` in compose (use `expose:`), route everything through nginx.
  2. nginx: `proxy_set_header X-Forwarded-For $remote_addr;` (overwrite, do not append client-supplied values).
  3. uvicorn: `--proxy-headers --forwarded-allow-ips=<nginx container IP/CIDR>`.
  4. Keep the in-memory limiter only for a single worker; use `storage_uri="redis://..."` for multi-worker.
  Also add per-form and global caps (see M-05).

---

## MEDIUM

### M-01 Refresh-token rotation is not atomic: same token can be redeemed twice (PROVEN)
- File: `backend/app/services/auth_service.py:88-107` (read row at `:92`, `row.revoked = True` at `:106`, commit inside `issue_tokens`)
- Problem: check-then-act without a row lock or conditional UPDATE. Two concurrent requests both see `revoked=False`.
- Proof (`race.py`): two threads refreshing the same token -> `['OK:BrUo-YqI', 'OK:x-mOBRFs']`; table afterwards `[(1, True), (2, False), (3, False)]` (two live children). Defeats single-use rotation and the reuse detector (a stolen token can be forked without tripping it).
- Fix:
  ```python
  res = db.execute(update(RefreshToken)
        .where(RefreshToken.id == row.id, RefreshToken.revoked.is_(False))
        .values(revoked=True))
  if res.rowcount != 1:
      _revoke_all_for_user(db, row.user_id); db.commit()
      raise UnauthorizedError("Invalid refresh token")
  ```
  (or `select(...).with_for_update()` on PostgreSQL).

### M-02 Multi-tab / transient-failure logouts (PROVEN for backend; frontend CODE-VERIFIED)
- Files: `auth_service.py:95-100` (reuse => revoke ALL user tokens), `frontend/src/services/api.ts:45-54,75-85`, `frontend/src/context/AuthContext.tsx:259-267`
- Problem: Axios stores the refresh token in localStorage and each tab refreshes independently. Tab 2 sending the already-rotated token is treated as theft and wipes every session. Separately, any failure of `/auth/refresh` (including network error or 5xx) and any failure of `fetchCurrentUser()` calls `clearTokens()` and redirects, so a blip logs the user out.
- Repro R5: `tab1 refresh 200`, `tab2 (stale) 401`, `tab1's NEW token afterwards 401`.
- Fix: add a short grace window (accept the previous token for ~10 s and return the same successor, or store `replaced_by`); in the client coordinate through `BroadcastChannel`/`storage` event or Web Locks (`navigator.locks.request('refresh', ...)`), and only `clearTokens()` when the refresh response is 401/403, not on network/5xx errors.

### M-03 OAuth `state` is a stateless, replayable JWT not bound to the browser (PROVEN)
- Files: `backend/app/auth/jwt.py:75-81`, `auth_service.py:156-158`, `routers/auth.py:50-60`, `frontend/src/pages/AuthCallbackPage.tsx:419-430`
- Problem: any anonymous caller can mint a valid state from `/auth/google` (unlimited, unauthenticated). The callback only checks signature/type/expiry; no nonce store, no cookie/session binding, and the frontend never compares state to a value it saved. Attacker can start a Google flow with their own account, give the victim the callback URL (`/auth/callback?code=A&state=S`), and log the victim into the attacker's account (login CSRF), then harvest forms/QRs the victim creates. Repro R6: same state verified twice.
- Fix: put a random `nonce` in the state, also store it in an httpOnly SameSite=Lax cookie (or `sessionStorage` on the SPA and compare before calling the callback), and check equality server-side; make the state single-use (server-side set with TTL). Add PKCE (`code_challenge`) as defence in depth.

### M-04 Tokens in localStorage with no CSP (CODE-VERIFIED)
- Files: `frontend/src/services/api.ts:8-30`, `frontend/nginx.conf:7-9` (no `Content-Security-Policy`)
- Problem: access (30 min) and refresh (7 days) tokens are readable by any XSS or compromised npm dependency; nothing in the app currently injects HTML (no `dangerouslySetInnerHTML`, React escapes customer text) so exploitability depends on supply chain, but there is no CSP backstop and the refresh token gives a week of access.
- Tradeoff: localStorage is simpler and immune to CSRF; httpOnly cookies remove token theft but need CSRF handling.
- Fix: keep the access token in memory only; move the refresh token to `Set-Cookie: rt=...; HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`; add CSP in nginx: `default-src 'self'; img-src 'self' blob: https://lh3.googleusercontent.com; style-src 'self' 'unsafe-inline'; connect-src 'self' <api origin>; frame-ancestors 'none'; base-uri 'none'`. At minimum add the CSP now.

### M-05 Public submission abuse and paid-API cost abuse (CODE-VERIFIED)
- Files: `routers/public.py:34-47`, `services/response_service.py:134-186`, `schemas/response.py:39-47`, `routers/sentiment.py:20,33`, `services/sentiment_service.py:211-230,320-370`
- Problem:
  1. Public submit is limited only per IP (10/min). No per-form/day cap, no CAPTCHA/proof-of-work, no body-size limit at the app (direct port 8000 has none; a 100-answer body with `value: Any` is parsed before validation). One slug (printed on a table) lets a botnet fill the DB and trigger one **paid** Anthropic call per submission (every text answer up to 2000 chars x up to 50 questions, clipped to 4000 chars for the model).
  2. Registration is free and unverified, and `/responses/{id}/analyze` and `/forms/{id}/analyze-pending` (30/min per IP, not per user) can re-bill the same responses unlimited times (`analyze_response` overwrites). Failed analyses stay `analyzed_at IS NULL` and are retried on every `analyze-pending` call.
  3. The limits key is IP only (see H-03).
- Fix: per-form daily cap (e.g. count in last 24 h, 429 above N) and per-slug limiter key (`key_func=lambda r: f"{ip}:{slug}"`); optional Turnstile/hCaptcha token on submit; spend guard (global per-day analysis counter, per-user quota; skip re-analysis when `analyzed_at` is set unless `force`); limit body size (`Content-Length` middleware, nginx `client_max_body_size 256k` on `/api/`); key authenticated limits by `user.id`.

### M-06 DB connection and worker thread held across slow model calls (UNPROVEN, code-verified)
- Files: `services/sentiment_service.py:278-298` (background task opens a session, loads the response, then calls the API), `:320-370` (`analyze_pending` sequential loop of up to 50 model calls inside a sync request), `database.py:9` (default pool 5 + 10 overflow, `pool_timeout=30`)
- Problem: the session is inside an open transaction while the HTTP call runs (timeout 20 s x (1+2 SDK retries) x 2 parse attempts = up to ~2 min per response). During an API slowdown each public text submission pins a pooled connection; ~15 concurrent ones exhaust the pool and every endpoint (including auth) starts returning 500/timeouts. `analyze_pending` can hold a connection and a threadpool thread for 50 x that.
- Fix: read data, `db.close()` (or `db.commit()`) before calling the model, reopen to persist; set `create_engine(..., pool_size=10, max_overflow=20, pool_timeout=10)`; move analysis to a real queue (arq/RQ/Celery) or at least a bounded `ThreadPoolExecutor`/semaphore (`MAX_CONCURRENT_ANALYSES=4`); make `analyze_pending` return after N calls with `remaining`, or run it as a background job.

### M-07 `analyze-pending` rescans non-analyzable responses forever and miscounts `remaining` (CODE-VERIFIED)
- File: `services/sentiment_service.py:312-369`
- Problem: responses with only choice answers return `NOTHING_TO_ANALYZE` without setting `analyzed_at`, so they match `_unanalyzed_filter` on every call. The loop loads all ids, then issues one query per id (N+1) and `skipped` responses do not count toward the 50 cap: a form with 10 000 choice-only responses costs 10 000 sequential queries per click (within one request holding a connection). `remaining = still_unanalyzed - skipped` is also wrong once the batch cap breaks the loop early, and the UI "Unanalyzed" tab shows them forever.
- Fix: mark such rows (`analyzed_at = now()`, `sentiment_label = NULL`) or add a `sentiment_skipped` flag, filter them out in `_unanalyzed_filter`, and `LIMIT PENDING_BATCH_SIZE` in SQL with `selectinload` for the batch instead of per-id queries.

### M-08 Dependency and supply-chain hygiene (CODE-VERIFIED)
- Files: `backend/requirements.txt` (all `>=`, no lockfile/hashes), `.github/workflows/ci.yml` (no `pip-audit`/`npm audit`/image scan; actions pinned by tag), `backend/Dockerfile`
- Problems: floor `python-jose>=3.3.0` allows versions with known JWT issues (CVE-2024-33663 / CVE-2024-33664, fixed in 3.4.0; installed here is 3.5.0 so only the floor is wrong); python-jose and passlib are poorly maintained (PyJWT + `bcrypt` directly or `argon2-cffi` recommended); `bcrypt<4.1` pin (comment at line 9) may block security fixes (installed passlib is 1.9.6, so re-test whether the pin is still needed); builds are not reproducible; frontend uses fully caret-ranged very recent majors.
- Fix: pip-compile / `uv lock` with hashes, raise floors (`python-jose>=3.4.0`), add `pip-audit` and `npm audit --audit-level=high` jobs plus Dependabot, pin GitHub Actions by commit SHA, scan images (Trivy), digest-pin base images.

### M-09 Deployment hardening gaps (CODE-VERIFIED)
- Files: `docker-compose.yml:37-38,48-49`, `frontend/nginx.conf`, `frontend/Dockerfile:23-29`
- Problems: (a) no TLS anywhere and no HSTS, tokens travel in clear in the default stack (`VITE_API_URL=http://localhost:8000` is baked in); (b) backend `8000` published to the host, bypassing nginx (relevant to H-03); (c) nginx security headers are server-level `add_header`; the `/assets/` block adds its own `add_header` which **drops** the inherited `nosniff/X-Frame/Referrer-Policy` headers there; no CSP, no `Permissions-Policy`, `server_tokens` on; (d) no `client_max_body_size`, no `limit_req`, no `proxy_read_timeout` tuning for `/api/`; (e) nginx runs as root (`nginx:1-alpine`); no `read_only`, `cap_drop`, `no-new-privileges`, resource limits in compose; `index.html` has no `Cache-Control: no-cache`; (f) DB password strength not enforced (H-02).
- Fix: terminate TLS at a reverse proxy/ingress with HSTS; `expose: ["8000"]` for backend; repeat headers in `/assets/` (or use an `include security-headers.conf`), `server_tokens off; client_max_body_size 256k;`, `limit_req_zone`; use `nginxinc/nginx-unprivileged`; add `security_opt: [no-new-privileges:true]`, `cap_drop: [ALL]`, `read_only: true` + tmpfs.

### M-10 Dashboard overview scans every rating answer on each load (CODE-VERIFIED)
- File: `services/analytics_service.py:158-165` (`select Answer.value, count GROUP BY Answer.value` over all of the owner's answers, all time)
- Problem: O(total rating answers of the owner) per dashboard request, uncached, parsed in Python. Fine at demo scale, linear degradation with usage; the same grouped scan is repeated in `_question_stats`.
- Fix: `SELECT avg(CAST(a.value AS INTEGER))` (rating values are stored as bare JSON integers, so the text is castable) with the same joins, or maintain counters on `responses`/`forms`; add a short TTL cache (30-60 s) on `/analytics/overview`; index `questions(form_id, type)` helps the join.

### M-11 Single ~1.3 MB JS chunk; public page ships the whole dashboard (CODE-VERIFIED, size per task brief, build not run to avoid writing `dist/`)
- File: `frontend/src/App.tsx:3-13` (all pages imported statically; no `React.lazy`/`Suspense` anywhere)
- Problem: customers scanning a QR on mobile data download recharts, framer-motion, react-hook-form, zod and all owner pages before seeing `/f/:slug`.
- Fix:
  ```tsx
  const FormAnalyticsPage = lazy(() => import('@/pages/FormAnalyticsPage'))
  // ...wrap <Routes> in <Suspense fallback={<Spinner/>}>
  ```
  Lazy-load every page (at least analytics/recharts, builder), keep `PublicFormPage` minimal, add `build.rollupOptions.output.manualChunks` for `recharts` and `framer-motion`, and move `shadcn` (CLI) from `dependencies` to `devDependencies`.

---

## LOW

- **L-01 Refresh table hygiene** - `models/refresh_token.py:22` `token_hash` index is non-unique and rows are never purged (revoked/expired rows accumulate for ever). Make the index unique (new migration) and add a periodic `DELETE ... WHERE expires_at < now() - interval '1 day'`.
- **L-02 API docs exposed** - `main.py:18` leaves `/docs`, `/redoc`, `/openapi.json` enabled (repro R8: 200). Set `docs_url=None, redoc_url=None, openapi_url=None` when `ENV=production`.
- **L-03 No per-account throttling / enumeration** - login limited per IP only (`routers/auth.py:25`): distributed guessing against one account is not limited; `register` returns 409 `email_exists` (`auth_service.py:39-40`), which enumerates accounts (mandated by the contract; accept or switch to generic "check your email" once verification exists). Login timing is equalised (`jwt.py:25-33` dummy hash): verified OK.
- **L-04 CORS** - `main.py:23-29` `allow_credentials=True` with `allow_methods/headers=["*"]`; no cookies are used, so credentials are unnecessary. Set `allow_credentials=False` (or when moving refresh token to a cookie, keep explicit methods/headers).
- **L-05 Honeypot weaknesses** - returns `201 {"id": 0}` (repro R8) so a bot can detect the trap by the id; the field is named `website` (`DynamicForm.tsx:67`), a common browser/password-manager autofill target, so an autofilled real customer gets a "thank you" and the response is silently dropped. Rename (e.g. `contact_url_2`), use `autocomplete="new-password"`/`off` plus a time-to-submit check, and return a plausible random id.
- **L-06 Prompt-injection integrity (UNPROVEN)** - well mitigated (delimited untrusted block, `<`/`>` neutralised `sentiment_service.py:84-87`, strict Pydantic output, clamped score, 140-char summary, 5x30-char themes, no tools), but a customer can still steer `label/score/summary/themes` shown to the owner (e.g. "rate this positive"), and a 30-char theme can carry a phishing nudge. Treat model output as untrusted text (it is rendered escaped), consider also showing the raw answer next to the summary, and add adversarial fixtures to tests.
- **L-07 Inline styles (CLAUDE.md rule)** - `components/analytics/RecentNegativeList.tsx:31`, `SentimentDonut.tsx:81`, `ThemeList.tsx:26` use `style={{...}}` (dynamic colour/width). Replace with Tailwind classes via a lookup map (`bg-rose-500`) and `w-[calc(var(--w)*1%)]`/CSS variable or a `data-*`-driven class.
- **L-08 Dead/redundant frontend code** - `hooks/useResponses.ts:516` invalidates `['form-analytics']`, a key that does not exist (the real key is `['analytics','form',...]`, already covered by `['analytics']`); `FormAnalyticsPage` fetches the whole form just for the title (`analyticsService.ts:20-23`); `LoginForm` password `min(8)` blocks login of any shorter legacy password.
- **L-09 FRONTEND_URL default** - `config.py:22` defaults to `http://localhost:3000`; if unset in production, printed QR codes and the Google `redirect_uri` silently point at localhost. Validate it is an `https://` URL when not in dev.
- **L-10 Sync DB work in async route** - `routers/auth.py:56-60` `async def google_callback` runs `auth_service.google_login` (blocking DB I/O, commits) on the event loop. Make the route `def` and run `fetch_profile` via `anyio.from_thread`, or wrap with `run_in_threadpool`.
- **L-11 Container flags** - `backend/Dockerfile:47`: no `--proxy-headers/--forwarded-allow-ips` (H-03), single worker, `pip install` without `--require-hashes`; base images floating tags; local venv is Python 3.13 while Docker/CI use 3.11 (test on both).
- **L-12 Response headers** - authenticated JSON has no `Cache-Control: no-store`; QR responses have `private, max-age=60` but no `X-Content-Type-Options: nosniff` (SVG is only displayed through an `<img>` blob, so script execution is not possible); uvicorn/nginx version headers exposed.
- **L-13 Form update edge cases** - `form_service.py:167-215`: choice `options` may be edited/removed after responses exist (old answers then reference options that no longer exist; analytics distribution still works); `has_responses` check is a TOCTOU against a concurrent public submit (a response could be written between check and commit, then a question deleted cascades its answers). Lock the form row (`with_for_update`) in `update_form`/`delete`.

---

## INFO

- **I-01 Clean checks** - no `print()`, `console.*`, TypeScript `any`/`@ts-ignore`, raw SQL, `dangerouslySetInnerHTML`, or committed secrets; ruff clean; ORM everywhere; `FormCreate`/`QuestionIn` use `extra="ignore"` so no mass assignment of `owner_id/status/slug`.
- **I-02 `frontend/src/types/index.ts` is stale vs `PRPs/api-contract.md`** (only `Token` is still imported, by `services/api.ts:6`): `Question` uses `text/order` (contract: `label/position`); `Form.owner_id` is not in `FormOut`; `Response` is flattened (`sentiment_label`, `sentiment_score`...) whereas the contract nests `sentiment: SentimentOut|null` and `answers: AnswerOut[]` (`question_label`, `question_type`); `Answer` has `id/response_id`; `User` lacks `is_active/is_verified/role`; `Token.token_type: string` vs `"bearer"`; `AnalyticsOverview.average_rating` vs `avg_rating` and no `responses_last_30_days`; `FormAnalytics` shape is wrong (no `questions`, `recent_negative`, `sentiment_distribution`...); `ApiErrorBody` is `{detail,message}` instead of `{error:{code,message}}`; `PublicSubmission.value` allows `null/string[]`. Fix: delete the file's duplicates and re-export from `types/{auth,forms,reviews,analytics}.ts`; change `api.ts` to `import type { Token } from '@/types/auth'`. Module-specific types (`types/auth.ts`, `reviews.ts`) match the contract.
- **I-03 Test coverage gaps to cover (tests were being written concurrently)** - concurrent refresh race (M-01), Google link of unverified password account (H-01), state replay (M-03), rate limiting behind proxy headers (H-03), body-size/answer-count abuse, `analyze-pending` with choice-only responses (M-07), prompt-injection fixtures, PostgreSQL-specific analytics (CI has a Postgres service but local tests use SQLite - confirm `conftest.py` really targets it), frontend: refresh interceptor with concurrent 401s and with network error (M-02), honeypot autofill.
- **I-04 Model id** - `SENTIMENT_MODEL=claude-haiku-5-5` (`config.py:25`, compose, CI) could not be validated offline; an invalid id makes every analysis fail with `APIError` (logged, `analyzed_at` stays NULL, so M-07/M-05 retries amplify). Add a startup/health check or a clear config note.

---

## Verified OK (checked by reading and, where noted, by reproduction)

- **Ownership/IDOR**: every owner route goes through `get_owned_form` or `get_owned_response` (join on `Form.owner_id`); reproduced R2: user B receives **404** (never 403) on GET/PUT/DELETE/PATCH form, QR, responses list, response get/delete, analyze, analyze-pending, form analytics; unauthenticated -> 401. Analytics overview scoped by `Form.owner_id`.
- **Public endpoints leak nothing**: draft and unknown slug both 404; public payload keys `title, description, slug, questions` only (no owner id, status, form id); closed -> 410 `form_closed`; answers validated against that form's questions (unknown/duplicate ids rejected, choice must be in options, rating/nps strict ints and bool excluded, text <= 2000).
- **JWT**: `type` claim enforced in `decode_token`; repro R3: refresh token as access 401, `oauth_state` as access 401, `alg=none` 401; `algorithms=[settings.ALGORITHM]` pinned (no algorithm confusion); `sub` parsed defensively; inactive users rejected on each request; refresh tokens stored only as SHA-256 hash, unique `jti`; reuse of a revoked token revokes the family.
- **Passwords**: bcrypt via passlib (cost 12 default), 72-byte guard on register, dummy-hash verification to equalise timing for unknown/Google-only accounts, never returned (`UserOut` has no hash), `hashed_password` nullable for Google-only users.
- **Google OAuth**: authorization-code flow with fixed Google endpoints (no SSRF surface), `redirect_uri` derived from config (not request), `email_verified is True` required, `sub` matching first, upstream errors logged without tokens and not echoed to clients, 10 s timeouts.
- **Injection/XSS**: ORM only; no raw SQL; React escapes all customer text (`whitespace-pre-wrap` display); QR SVG built by segno from server-controlled URL and shown via blob `<img>`; slugs are `[a-z0-9-]` + 8 random chars; frontend uses `encodeURIComponent(slug)`.
- **Secrets/logging**: customer text never logged (only ids/counts/exception class names); no tokens logged; `.env` ignored by git and by docker contexts; DB not published in compose; backend runs as non-root uid 10001; healthchecks present; CI has `permissions: contents: read`, no secrets used.
- **Error handling**: consistent `{"error":{"code","message"}}` for AppException, HTTP, 422 (only field messages, no input echo), 429, and a generic 500 with server-side `logger.exception` (no stack trace leaked).
- **Performance basics**: `selectinload` for questions/answers (no N+1 on list endpoints), response counts via one grouped query, themes capped (`THEME_ROW_CAP=5000`), pagination bounded (`page_size<=100`), indexes in `0001_initial_schema.py` match query patterns (`responses(form_id, submitted_at)`, `(form_id, sentiment_label)`, `forms(owner_id,status)`, `answers(response_id)`, `answers(question_id)`, unique `forms.slug`, `users.email/google_id`); analytics date bucketing uses `timezone('UTC', ...)` cast to date on PostgreSQL.
- **Frontend**: single in-flight refresh promise, `_retry` guard against loops, public pages never redirect to login, QR object URL revoked on cleanup, honeypot present, ProtectedRoute has accessible loading status, forms use labels/aria attributes, `AbortSignal` used for the public form fetch.

## Could not verify

- PostgreSQL-specific behaviour (all repros ran on SQLite): `GROUP BY timezone('UTC', col)` with repeated bind parameters under psycopg2 (client-side interpolation, should be fine; would need re-check if switching to psycopg3/asyncpg), enum group-by, `IS NOT NULL` on JSON columns, and the ~Alembic enum creation/drop on a real server.
- Real behaviour of the Anthropic API/model id, SDK retry timing (M-06 duration is computed from configured constants), and actual cost.
- Docker image builds, nginx runtime behaviour (header inheritance claim in M-09(c) is standard nginx semantics, not executed), TLS.
- Frontend bundle size (build not run to keep the review write-free), runtime accessibility with a screen reader/axe.
- Known-CVE status of installed packages (no network: `pip-audit`/`npm audit` not run).
- Pool exhaustion (M-06) and analyze-pending N+1 timing (M-07) were reasoned from code, not load-tested.

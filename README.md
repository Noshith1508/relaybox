# RelayBox

**Live Webhook Inspector, HMAC Verifier & SSRF-Protected Replay Studio**

RelayBox captures incoming webhooks in real time, verifies **HMAC-SHA256** signatures against the exact raw request body, streams events to a dark-mode React dashboard via **Server-Sent Events (SSE)**, and lets developers diff payloads and replay events safely without risking internal network exposure.

- **Live App:** [relaybox-psi.vercel.app](https://relaybox-psi.vercel.app/)
- **Backend API:** [relaybox-ose2.onrender.com](https://relaybox-ose2.onrender.com)
- **Health Check:** [relaybox-ose2.onrender.com/api/health](https://relaybox-ose2.onrender.com/api/health)
- **Note:** The backend runs on Render's free tier, so the first request after inactivity may take ~50s to wake up.

---

## Key Features

- **Real-Time Webhook Streaming (SSE):** Incoming requests sent to `/hook/:slug` persist to PostgreSQL and broadcast immediately over `GET /api/endpoints/:id/stream` with a 25-second `: ping` heartbeat to keep connections alive through proxies.
- **Timing-Safe HMAC-SHA256 Verification:** Captures raw request bodies (capped at `100kb`) before JSON parsing, supports optional `sha256=` prefixes, compares digests with `crypto.timingSafeEqual` (checking buffer length first), and classifies events as `VALID`, `TAMPERED`, `MISSING`, or `UNSIGNED`.
- **SSRF-Protected Replay Engine:** Before forwarding a captured event, RelayBox restricts protocols to `http:`/`https:`, resolves all IPv4/IPv6 addresses via `dns.promises.lookup`, blocks loopback/private/link-local/reserved ranges (including `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `0.0.0.0/8`, `::1`, `fc00::/7`, `fe80::/10`, and IPv4-mapped IPv6), disables automatic redirects (`redirect: 'manual'`), strips hop-by-hop headers (`host`, `content-length`, `connection`), enforces a 10-second `AbortSignal.timeout`, and records status/latency in `replay_attempts`.
- **Auth & Tenant Isolation:** JWT authentication (`bcryptjs` + `jsonwebtoken`), rate limiting on `/api/auth`, strict per-user endpoint/request ownership checks, and `hasSecret: boolean` responses so raw `hmac_secret` values are omitted from `GET /api/endpoints`.
- **Developer Inspector Tools:** 1-click signed demo webhook presets (`razorpay`, `github`, `tampered`), line-by-line **Payload Diff**, **Copy as cURL**, search (`?q=`), cursor pagination, and full replay history.

---

## Tech Stack & Architecture

Monorepo structured into `shared/`, `server/`, and `client/`:

| Layer | Technologies |
| :--- | :--- |
| **Frontend (`client/`)** | React, TypeScript, Vite, Vanilla CSS (dark mode), `lucide-react`, Vercel |
| **Backend (`server/`)** | Node.js, Express 5, TypeScript, Zod, `pg`, Helmet, CORS, Render (Singapore) |
| **Database** | PostgreSQL on Neon (Singapore) with `JSONB` payloads and `GIN` indexes |
| **Testing** | Vitest & Supertest (21 automated tests across unit and live DB integration suites) |

---

## Automated Tests

21 tests passing across server and client packages:

- `server/tests/hmac.test.ts` (4 tests): `UNSIGNED`, `MISSING`, `VALID`, `sha256=` prefix, and `TAMPERED` cases.
- `server/tests/ssrf.test.ts` (8 tests): Blocks `127.0.0.1`, `localhost`, `169.254.169.254`, private RFC 1918 subnets, `::1`, and non-HTTP schemes like `file://`.
- `server/tests/app.test.ts` (6 tests): Live Neon DB integration suite covering health check, auth guards, webhook capture (including non-JSON and `100kb` cap checks), cross-user IDOR isolation, SSRF replay blocking, and demo webhook triggers.
- `client/src/utils/*.test.ts` (3 tests): Unit tests for `buildCurlCommand` and `computeLineDiff`.

---

## API Overview

| Method & Route | Auth | Purpose |
| :--- | :--- | :--- |
| `GET /api/health` | Public | Database connectivity check |
| `POST /api/auth/register` / `login` | Public | Issue JWT token (rate-limited) |
| `GET /api/auth/me` | JWT | Verify current user session |
| `GET / POST /api/endpoints` | JWT | List (without raw secrets) or create endpoints |
| `DELETE /api/endpoints/:id` | JWT | Delete owned endpoint |
| `ALL /hook/:slug` | Public | Capture raw webhook, verify HMAC, persist, broadcast via SSE |
| `GET /api/endpoints/:id/requests` | JWT | Search & cursor-paginated captured requests |
| `GET /api/endpoints/:id/stream` | JWT / `?token=` | Live SSE stream for incoming webhooks |
| `POST /api/endpoints/:id/test-webhook` | JWT | Fire demo webhook (`razorpay`, `github`, `tampered`) |
| `POST /api/requests/:id/replay` | JWT | SSRF-guarded replay forwarding & latency logging |
| `GET /api/requests/:id/replays` | JWT | Replay attempt history for a request |

---

## Local Setup

1. **Install dependencies** inside `server/` and `client/`:
   ```bash
   cd server && npm install
   cd ../client && npm install
   ```

2. **Create `server/.env`:**
   ```env
   PORT=4000
   DATABASE_URL=postgresql://<user>:<password>@<host>/<db>?sslmode=verify-full
   JWT_SECRET=<random-secret-min-16-chars>
   CLIENT_ORIGIN=http://localhost:5173
   ```

3. **Apply schema migration & start both servers:**
   ```bash
   cd server
   npx tsx src/db/migrate.ts
   npm run dev
   ```
   In a second terminal:
   ```bash
   cd client
   npm run dev
   ```

4. **Run tests:**
   ```bash
   cd server && npm test
   cd ../client && npm test
   ```

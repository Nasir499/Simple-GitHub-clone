# Verification & Benchmark Envelope

All metrics in this directory are locally measured, reproducible outputs. No production-scale extrapolations or unverified numbers are recorded.

## Host & Runtime Environment

| Property | Value |
|---|---|
| OS | Windows (`win32` `10.0.26300`, `x64`) |
| CPU | `AMD Ryzen 7 6800H with Radeon Graphics` (16 logical cores) |
| Memory | `15.26 GB` RAM |
| Node.js | `v22.20.0` |
| npm | `11.1.0` |
| Database / Storage | In-memory Mongoose model & S3 client stubs (offline sandbox; no live MongoDB Atlas or AWS S3 calls) |

## Baseline Package Audit

| Package | Existing Scripts | Baseline Status |
|---|---|---|
| `backend/package.json` | `test` (placeholder exit 1), `start` | No automated tests; `npm test` failed with exit code `1` |
| `frontend/package.json` | `dev`, `build`, `lint`, `preview` | `npm run lint` exited `1` (1 error, 0 warnings); `npm run build` exited `0` (115 modules, `1.82s`) |
| `mygit/package.json` | `start` | No `test` script |

## Verified Results Summary

| Check / Suite | Command | Exit | Result | Key Verified Metrics | Artifact |
|---|---|---|---|---|---|
| **Backend API & RBAC** | `cd backend && npm run test:coverage` | `1` | `8/9` passed (`1` security finding) | `2,633.1 ms`; `77.92%` line / `68.92%` branch / `89.36%` function coverage | [`backend-test-summary.json`](backend-test-summary.json) |
| **`mygit` CLI Sync** | `cd mygit && npm test` | `0` | `7/7` passed (`100%`) | `11,513.84 ms`; `7` temp repo fixtures; avg `push 403.28 ms`, `pull 431.70 ms`, `revert 378.51 ms` | [`mygit-test-summary.json`](mygit-test-summary.json) |
| **Frontend ESLint** | `cd frontend && npm run lint` | `1` | `1` error, `0` warnings | `no-unused-vars` (`apiBaseUrl`) at `frontend/src/components/repo/RepoDetail.jsx:176:9` | [`frontend-smoke-summary.json`](frontend-smoke-summary.json) |
| **Frontend Vite Build** | `cd frontend && npm run build` | `0` | Passed | `115` modules in `1.82s`; `dist/` `327.93 kB` raw / `101.36 kB` gzip (`index.js` `296.49 kB` / `95.19 kB` gzip) | [`frontend-smoke-summary.json`](frontend-smoke-summary.json) |
| **Frontend Route Smoke** | `node frontend/tests/smoke.mjs` | `0` | Passed (`5/5` routes) | `Login`, `Signup`, `Dashboard`, `RepoDetail`, `IssueDetail` wired + auth guard + `vite preview` `200 OK` | [`frontend-smoke-summary.json`](frontend-smoke-summary.json) |
| **Local Load & Contention** | `node benchmarks/load-bench.mjs` | `0` | Passed (`0` `5xx`) | `2,193` reqs in `5.03s` (`20` concurrent, `50` warmup) = `435.62 RPS`; `1,755` `2xx` / `438` `4xx` (`403`); `p50 46.26 ms`, `p95 64.91 ms`, `p99 68.23 ms`, `max 72.55 ms`; avg payload `32,797 B` (`max 210,457 B`) | [`load-summary.json`](load-summary.json) |

## Backend Coverage Breakdown

| File / Module | Line % | Branch % |
|---|---|---|
| **All Files** | `77.92%` | `68.92%` |
| `middlewares/auth.middleware.js` | `100.00%` | `100.00%` |
| `middlewares/authorize.middleware.js` | `78.13%` | `55.56%` |
| `middlewares/authorize-issue.middleware.js` | `81.08%` | `55.56%` |
| `controllers/user.controller.js` | `85.16%` | `65.08%` |
| `controllers/repo.controller.js` | `84.40%` | `52.08%` |
| `controllers/issue.controller.js` | `78.50%` | `45.00%` |
| `routes/main.route.js` | `7.13%` | `100.00%` |

## Findings & Environment Constraints

- **Security Finding (`SEC-001`):** `backend/controllers/user.controller.js:79` (`getUserProfile`) calls `user.toObject()` instead of `user.toJSON()`, returning the bcrypt `password` hash in `GET /getProfile/:id` responses.
- **Ignore Rule Gap:** `mygit/utils/ignore.js` loads `.gitignore` only; `.mygitignore` is not read.
- **Tooling Constraints:** `k6`, `artillery`, `mongod`, and a headless browser (`jsdom`/Playwright) were unavailable in the offline sandbox, so load tests used `benchmarks/load-bench.mjs` against in-memory stubs and frontend smoke checks verified `vite preview` HTTP `200` responses and static route/auth-guard wiring.

## Artifacts

- [`backend-test-summary.json`](backend-test-summary.json) — Backend API, auth, RBAC, and CRUD test results & coverage
- [`mygit-test-summary.json`](mygit-test-summary.json) — `mygit` CLI correctness, ignore rules, and sync latency results
- [`frontend-smoke-summary.json`](frontend-smoke-summary.json) — ESLint, Vite production bundle sizes, and route/auth smoke checks
- [`load-summary.json`](load-summary.json) — Local HTTP load & contention benchmark (RPS, status codes, `p50`/`p95`/`p99` latency, payload sizes)
- [`load-bench.mjs`](load-bench.mjs) — Reproducible Node.js load & contention benchmark runner

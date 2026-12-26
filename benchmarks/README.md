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

## Artifacts

- `benchmarks/backend-test-summary.json` — Backend API, auth, RBAC, and CRUD test results & coverage
- `benchmarks/mygit-test-summary.json` — `mygit` CLI correctness, ignore rules, and sync latency results
- `benchmarks/frontend-smoke-summary.json` — ESLint, Vite production bundle sizes, and route/auth smoke checks
- `benchmarks/load-summary.json` — Local HTTP load & contention benchmark (RPS, status codes, `p50`/`p95`/`p99` latency, payload sizes)

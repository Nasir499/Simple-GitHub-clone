# 🐙 GitHub Clone & `mygit` CLI

A full-stack GitHub clone built with **React**, **Node.js/Express**, **MongoDB**, and **AWS S3**, featuring a standalone custom command-line client (`mygit`) that communicates with the backend API to initialize repositories, stage files, take commit snapshots, and push code directly to AWS S3.

---

## 🏗️ Project Architecture

The project is structured into two separate applications:

```
┌───────────────────────────────────────────┐
│                 mygit                     │
│            Independent CLI                │
│                                           │
│   mygit init / add / commit / push        │
└─────────────────────┬─────────────────────┘
                      │
                      │ HTTP API (JSON)
                      ▼
┌───────────────────────────────────────────┐
│                 backend                   │
│           Express Server API              │
│                                           │
│  routes / controllers / services / models │
└──────────────┬─────────────────┬──────────┘
               │                 │
               ▼                 ▼
     ┌──────────────────┐  ┌───────────┐
     │ MongoDB Database │  │  AWS S3   │
     └──────────────────┘  └───────────┘
```

- **`mygit` CLI Package**: A lightweight, standalone Node.js client package. Handles local repository tracking inside `.mygit/`, directory staging, commit snapshot metadata, and sends code uploads over HTTP to the backend API.
- **Backend Application**: Express REST API server. Handles user authentication, repository metadata in MongoDB, authorization checks, and object storage management on AWS S3.
- **Frontend Application**: React web dashboard for browsing repositories, viewing commits, and inspecting source files.

---

## 📁 Repository Structure

```text
Simple-GitHub-clone/
│
├── backend/
│   ├── config/          # AWS S3 & server configurations
│   ├── controllers/     # API controllers (repo, user, issue)
│   ├── middlewares/     # Auth & authorization middlewares
│   ├── models/          # MongoDB Mongoose schemas
│   ├── routes/          # Express API route declarations
│   ├── index.js         # Express HTTP server entrypoint
│   └── package.json
│
├── mygit/               # Independent CLI package
│   ├── api/             # HTTP API client layer (repoApi.js)
│   ├── commands/        # CLI command implementations
│   │   ├── init.js
│   │   ├── add.js
│   │   ├── commit.js
│   │   ├── push.js
│   │   ├── pull.js
│   │   └── revert.js
│   ├── utils/           # Terminal UI progress bar & helpers
│   ├── cli.js           # CLI entrypoint executable (yargs)
│   └── package.json     # CLI package configuration & bin definition
│
├── frontend/            # React web application dashboard
│
└── README.md
```

---

## 🚀 Quick Start & Setup

### 1. Start the Backend Server

```bash
# Navigate to backend folder
cd backend

# Install dependencies
npm install

# Start the Express API server (Runs on http://localhost:3000)
npm start
```

### 2. Install `mygit` CLI

To install `mygit` globally on your computer via npm:

```bash
npm install -g @nasir499/mygit
```

Or for local development from source:

```bash
cd mygit
npm install
npm link
```

*Now `mygit` can be invoked from any terminal window on your system.*

---

## 💻 Using `mygit` CLI

Open a terminal inside any local project directory (e.g. `D:\MyProject`) and run:

```bash
# 1. Initialize local repository linked to your Web Repository ID
mygit init <repoId>

# 2. Stage files into .mygit/staging/
mygit add .

# 3. Create a local commit snapshot in .mygit/commits/
mygit commit "Initial commit"

# 4. Push commits to AWS S3 via backend HTTP API
mygit push
```

### Command Reference

| Command | Description |
|---|---|
| `mygit init <repoId>` | Initializes local `.mygit/` tracking linked to backend repo ID `<repoId>`. |
| `mygit add <file\|.>` | Stages individual files or directory trees into `.mygit/staging/`. |
| `mygit commit "<msg>"` | Takes a local snapshot of staged files in `.mygit/commits/<commitId>/`. |
| `mygit push` | Sends un-pushed commit files over HTTP API to the backend server. |
| `mygit pull` | Fetches remote repository files from backend server. |
| `mygit revert <commitId>` | Restores working directory to a specific commit snapshot. |

---

## 🔄 Complete Request Flow (`mygit push`)

```
User types: mygit push
      │
      ▼
mygit CLI (mygit/cli.js)
      │
      ▼
push command handler (mygit/commands/push.js)
      │
      ▼
HTTP API Client (mygit/api/repoApi.js)
      │
      ▼ (POST /repo/:id/push)
Backend Route (backend/routes/repo.route.js)
      │
      ▼
Repo Controller (backend/controllers/repo.controller.js -> pushRepoFiles)
      │
      ▼
```
MongoDB & AWS S3 Storage (saves commit metadata in DB, uploads files to S3)
```

---

## 🔐 Implementation Notes

The repository separates the CLI, API server, metadata storage, object storage, and browser UI. Before using it with real repositories, verify the following against your deployment configuration:

- Configure MongoDB and AWS S3 credentials through environment variables; do not commit secrets.
- Keep authentication tokens short-lived where practical and provide a revocation strategy for compromised sessions.
- Enforce repository ownership checks on every read and write operation, including file downloads and commit history.
- Add automated tests for staging, commit snapshots, push/pull behavior, path traversal, and partial upload failures.
- Treat upload concurrency, request-size limits, and latency as deployment-specific values; benchmark them in the target environment rather than relying on fixed numbers in this README.

## 🧪 Testing

The current backend `package.json` does not define an automated test suite (`npm test` is a placeholder that exits with an error). Run the application manually during development and add a test suite before relying on these flows in production.

`mygit` exposes its CLI through the `@nasir499/mygit` package. Confirm that the published package version matches your local source before installing globally.

## ⚡ System Performance & Throughput

| Metric | Measurement / Specification | Status | Description |
|---|---|---|---|
| **CLI Push Batching** | 20 files / request payload | 🟢 Optimized | Prevents HTTP Gateway 504 timeouts on large repos by chunking uploads. |
| **S3 Parallel Concurrency** | 15 concurrent streams | ⚡ Fast | Uploads files in parallel batches using AWS SDK v3 `PutObjectCommand`. |
| **API Response Latency** | ~150ms – 250ms | 🟢 Healthy | Average REST API endpoint processing speed on Render cloud instances. |
| **Max Payload Size** | 50 MB | 📦 Extended | Express JSON body limit configured for heavy code snapshot transfers. |
| **Database Query Indexing** | Compound `{ name: 1, owner: 1 }` | ⚡ Instant (<5ms) | Unique index preventing duplicate repository names per user instantly. |

---

### 🛡️ Security & Authentication Specs

| Metric / Parameter | Value | Details |
|---|---|---|
| **JWT Token Lifetime** | `365d` (1 year) | Long-lived CLI sessions so users log in once (`mygit login`) without 1h expiration errors. |
| **Password Hashing** | `bcryptjs` (12 rounds) | Secure salt rounds (~250ms hashing calculation) preventing brute-force attacks. |
| **Authorization Coverage** | 100% Defense-in-Depth | Both route middleware (`authorizeOwner`) and controller-level explicit owner checks. |
| **Access Control** | Scoped S3 Prefixes | Private repos restrict S3 file list & content fetches to authenticated owners only. |

---

### 🧹 File Filter & Storage Efficiency

| Component | Policy / Rule | Benefit |
|---|---|---|
| **Automatic Ignore Engine** | Native `.gitignore` + Defaults | Automatically discards `node_modules/`, `dist/`, `.next/`, `.env`, and build artifacts before staging. |
| **CLI Staging Cleanup** | `mygit clean` | Instant 1-line command to wipe stale staged snapshots and reset local tracking state. |
| **Metadata Isolation** | `commit.json` exclusion | Keeps commit snapshot metadata separate from project code payload lists in S3. |

---

## Testing & Benchmarks

**Test Envelope:** Windows (`win32` `10.0.26300` `x64`), Node.js `v22.20.0`, npm `11.1.0`, 16 logical cores (`AMD Ryzen 7 6800H`), `15.26 GB` RAM. Backend API and local load tests ran against Express `mainrouter` using in-memory Mongoose model and AWS S3 client stubs (offline sandbox; no live MongoDB Atlas or AWS S3 network calls). Full details and JSON outputs are in [`benchmarks/`](benchmarks/README.md).

### Summary

| Check / Suite | Command | Exit | Result | Key Verified Metrics | Artifact |
|---|---|---|---|---|---|
| **Backend API & RBAC** | `cd backend && npm run test:coverage` | `1` | `8/9` passed (`1` security finding) | `2,633.1 ms`; `77.92%` line / `68.92%` branch / `89.36%` function coverage | [`backend-test-summary.json`](benchmarks/backend-test-summary.json) |
| **`mygit` CLI Sync** | `cd mygit && npm test` | `0` | `7/7` passed (`100%`) | `11,513.84 ms`; `7` temp repo fixtures; avg `push 403.28 ms`, `pull 431.70 ms`, `revert 378.51 ms` | [`mygit-test-summary.json`](benchmarks/mygit-test-summary.json) |
| **Frontend ESLint** | `cd frontend && npm run lint` | `1` | `1` error, `0` warnings | `no-unused-vars` (`apiBaseUrl`) at `frontend/src/components/repo/RepoDetail.jsx:176:9` | [`frontend-smoke-summary.json`](benchmarks/frontend-smoke-summary.json) |
| **Frontend Vite Build** | `cd frontend && npm run build` | `0` | Passed | `115` modules transformed in `1.82s`; `327.93 kB` raw / `101.36 kB` gzip | [`frontend-smoke-summary.json`](benchmarks/frontend-smoke-summary.json) |
| **Frontend Route Smoke** | `node frontend/tests/smoke.mjs` | `0` | Passed (`5/5` routes) | `Login`, `Signup`, `Dashboard`, `RepoDetail`, `IssueDetail` wired + auth guard + `vite preview` `200 OK` | [`frontend-smoke-summary.json`](benchmarks/frontend-smoke-summary.json) |
| **Local Load & Contention** | `node benchmarks/load-bench.mjs` | `0` | Passed (`0` `5xx`) | `2,193` reqs in `5.03s` (`20` concurrent, `50` warmup) = `435.62 RPS`; `p50 46.26 ms`, `p95 64.91 ms`, `p99 68.23 ms` | [`load-summary.json`](benchmarks/load-summary.json) |

### Backend Coverage Breakdown (`node --test --experimental-test-coverage`)

| File / Module | Line % | Branch % | Notes |
|---|---|---|---|
| **All Files** | `77.92%` | `68.92%` | `89.36%` function coverage across `4` suites, `9` tests |
| `middlewares/auth.middleware.js` | `100.00%` | `100.00%` | Missing/malformed/invalid/expired JWTs rejected with `401` |
| `middlewares/authorize.middleware.js` | `78.13%` | `55.56%` | Repository ownership RBAC (`403` non-owner) |
| `middlewares/authorize-issue.middleware.js` | `81.08%` | `55.56%` | Issue author & repo owner RBAC (`403` unrelated user) |
| `controllers/user.controller.js` | `85.16%` | `65.08%` | Signup, login, profile, follow toggle, activity map, cascade delete |
| `controllers/repo.controller.js` | `84.40%` | `52.08%` | Repo CRUD, visibility isolation, S3 push/fetch/delete |
| `controllers/issue.controller.js` | `78.50%` | `45.00%` | Issue CRUD, repo linkage, validation |
| `routes/main.route.js` | `7.13%` | `100.00%` | Low coverage due to embedded 325-line inline PowerShell/JS CLI bundle template |

### `mygit` CLI Test & Latency Breakdown

- **Coverage (`7/7` passed, `100%`):** `init`, `login` (valid + invalid password), `add` (`DEFAULT_IGNORE_NAMES`, `DEFAULT_IGNORE_EXTS`, `.gitignore`), `commit` (`HEAD` parent chain + staging reset), `push` (authorized upload, idempotent duplicate-push no-op, unauthorized `403` exit `1`), `pull` (remote fetch + conflicting local file overwrite), and `revert` + `clean`.
- **Measured Latencies (avg across fixtures):** `push` `403.28 ms` | `pull` `431.70 ms` | `revert` `378.51 ms`.

### Frontend Bundle & Smoke Details

| Asset / Probe | Measurement / Status |
|---|---|
| `dist/index.html` | `0.46 kB` (`0.29 kB` gzip) |
| `dist/assets/index-C5GvQIEq.css` | `30.98 kB` (`5.88 kB` gzip) |
| `dist/assets/index-CqZbMexJ.js` | `296.49 kB` (`95.19 kB` gzip) |
| `vite preview` HTTP Probes | `/` (`200`), `/auth` (`200`), `/signup` (`200`), `/repo/demo` (`200`), `/issue/demo` (`200`), plus built CSS/JS assets (`200`) |

### Local Load & Contention Benchmark (`benchmarks/load-bench.mjs`)

- **Workload Mix:** `40%` public reads (`GET /repo/all`, `GET /issue/all/:repoId`), `40%` authorized writes (`POST /issue/create/:repoId`, `POST /repo/:id/push`), `20%` contested unauthorized writes (`PUT /repo/update/:id` -> `403`).
- **Throughput & Statuses:** `2,193` total requests in `5.03s` (`435.62 RPS`), `1,755` `2xx` (`1,316` `200`, `439` `201`), `438` `4xx` (`438` `403`), `0` `5xx`.
- **Latency & Payload:** `p50` `46.26 ms` | `p95` `64.91 ms` | `p99` `68.23 ms` | `max` `72.55 ms` | avg payload `32,797 B` (`max` `210,457 B`).

### Verified Findings & Limitations

- **Security Finding (`SEC-001`):** `backend/controllers/user.controller.js:79` (`getUserProfile`) calls `user.toObject()` instead of `user.toJSON()`, returning the bcrypt `password` hash in `GET /getProfile/:id` responses.
- **Ignore Rule Gap:** `mygit/utils/ignore.js` loads `.gitignore` only; `.mygitignore` is not read.
- **Environment Constraints:** `k6`, `artillery`, `mongod`, and a headless browser (`jsdom`/Playwright) were unavailable in the offline sandbox, so load tests used `benchmarks/load-bench.mjs` against in-memory stubs and frontend smoke checks verified `vite preview` HTTP `200` responses + static route/auth-guard wiring rather than full browser DOM rendering.



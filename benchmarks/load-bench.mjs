import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from '../backend/node_modules/express/index.js';

process.env.JWT_SECRET_KEY = 'bench-jwt-secret-key';

import { installInMemoryMocks } from '../backend/tests/helpers/mockStore.js';
import { mainrouter } from '../backend/routes/main.route.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUTPUT_PATH = path.join(__dirname, 'load-summary.json');

function percentile(sorted, p) {
    if (sorted.length === 0) return 0;
    const idx = Math.ceil((p / 100) * sorted.length) - 1;
    return Number(sorted[Math.max(0, Math.min(idx, sorted.length - 1))].toFixed(2));
}

async function doRequest(baseUrl, pathStr, { method = 'GET', token = null, body = null } = {}) {
    const headers = {};
    if (body !== null) headers['Content-Type'] = 'application/json';
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const t0 = performance.now();
    const res = await fetch(`${baseUrl}${pathStr}`, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined
    });
    const buf = await res.arrayBuffer();
    const latencyMs = performance.now() - t0;
    return { status: res.status, latencyMs, bytes: buf.byteLength };
}

async function main() {
    installInMemoryMocks();
    const app = express();
    app.use(express.json({ limit: '50mb' }));
    app.use(express.urlencoded({ limit: '50mb', extended: true }));
    app.use('/', mainrouter);

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
        // Seed users & repo
        const signupOwner = await fetch(`${baseUrl}/signup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'benchowner', email: 'owner@bench.local', password: 'Password123!' })
        }).then((r) => r.json());

        const signupAttacker = await fetch(`${baseUrl}/signup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'benchother', email: 'other@bench.local', password: 'Password123!' })
        }).then((r) => r.json());

        const repoRes = await fetch(`${baseUrl}/repo/create`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${signupOwner.token}`
            },
            body: JSON.stringify({ name: 'bench-repo', description: 'Load test repo', visibility: true })
        }).then((r) => r.json());
        const repoId = repoRes.repository._id;

        // Warmup: 50 requests
        for (let i = 0; i < 50; i++) {
            await doRequest(baseUrl, '/repo/all');
        }

        // Benchmark: 20 concurrent workers for 5 seconds
        const CONCURRENCY = 20;
        const DURATION_MS = 5000;
        const endAt = performance.now() + DURATION_MS;

        const latencies = [];
        const payloadBytes = [];
        const statusCounts = { '2xx': 0, '4xx': 0, '5xx': 0 };
        const byStatus = {};

        let seq = 0;
        const worker = async () => {
            while (performance.now() < endAt) {
                const idx = seq++;
                const op = idx % 5;
                let result;
                if (op === 0) {
                    result = await doRequest(baseUrl, '/repo/all');
                } else if (op === 1) {
                    result = await doRequest(baseUrl, `/issue/all/${repoId}`);
                } else if (op === 2) {
                    result = await doRequest(baseUrl, `/issue/create/${repoId}`, {
                        method: 'POST',
                        token: signupOwner.token,
                        body: { title: `Load issue ${idx}`, description: 'Benchmark payload' }
                    });
                } else if (op === 3) {
                    // Contested / unauthorized write (expects 403)
                    result = await doRequest(baseUrl, `/repo/update/${repoId}`, {
                        method: 'PUT',
                        token: signupAttacker.token,
                        body: { description: 'Unauthorized overwrite' }
                    });
                } else {
                    result = await doRequest(baseUrl, `/repo/${repoId}/push`, {
                        method: 'POST',
                        token: signupOwner.token,
                        body: {
                            commitId: `bench-${idx}`,
                            commitMessage: 'Bench push',
                            files: [{ path: `src/f${idx % 10}.js`, content: 'export const v = 1;' }]
                        }
                    });
                }

                latencies.push(result.latencyMs);
                payloadBytes.push(result.bytes);
                byStatus[result.status] = (byStatus[result.status] || 0) + 1;
                if (result.status >= 200 && result.status < 300) statusCounts['2xx']++;
                else if (result.status >= 400 && result.status < 500) statusCounts['4xx']++;
                else if (result.status >= 500) statusCounts['5xx']++;
            }
        };

        const benchStart = performance.now();
        await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
        const elapsedSec = (performance.now() - benchStart) / 1000;

        latencies.sort((a, b) => a - b);
        const totalRequests = latencies.length;
        const avgBytes = payloadBytes.length
            ? Math.round(payloadBytes.reduce((a, b) => a + b, 0) / payloadBytes.length)
            : 0;
        const maxBytes = payloadBytes.length ? Math.max(...payloadBytes) : 0;

        const summary = {
            tool: 'benchmarks/load-bench.mjs (Node v22 fetch, k6/artillery not installed)',
            environment: 'Local loopback (127.0.0.1) with in-memory Mongoose & S3 stubs',
            config: {
                concurrency: CONCURRENCY,
                duration_s: Number(elapsedSec.toFixed(2)),
                warmup_requests: 50,
                workload_mix: '40% public reads, 40% authorized writes (issue/push), 20% contested unauthorized writes (403)'
            },
            results: {
                total_requests: totalRequests,
                rps: Number((totalRequests / elapsedSec).toFixed(2)),
                status_buckets: statusCounts,
                status_codes: byStatus,
                latency_ms: {
                    p50: percentile(latencies, 50),
                    p95: percentile(latencies, 95),
                    p99: percentile(latencies, 99),
                    max: Number((latencies[latencies.length - 1] || 0).toFixed(2))
                },
                response_payload_bytes: {
                    avg: avgBytes,
                    max: maxBytes
                }
            }
        };

        await fs.writeFile(OUTPUT_PATH, JSON.stringify(summary, null, 2));
        console.log(JSON.stringify(summary, null, 2));
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});

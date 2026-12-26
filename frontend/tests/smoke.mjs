import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(FRONTEND_DIR, 'dist');
const ROUTE_FILE = path.join(FRONTEND_DIR, 'src', 'Route.jsx');

async function run() {
    const routeSrc = await fs.readFile(ROUTE_FILE, 'utf-8');
    const requiredComponents = ['Login', 'Signup', 'Dashboard', 'RepoDetail', 'IssueDetail'];
    const routeChecks = {};
    for (const comp of requiredComponents) {
        const present = routeSrc.includes(`import ${comp}`) && routeSrc.includes(`<${comp}`);
        assert.ok(present, `Route.jsx missing ${comp}`);
        routeChecks[comp] = 'wired';
    }
    assert.ok(routeSrc.includes('publicPaths = ["/auth", "/signup"]'), 'Auth guard publicPaths missing');
    assert.ok(routeSrc.includes('navigate("/auth")'), 'Unauthenticated redirect to /auth missing');

    // Start vite preview on a dedicated local port and probe built assets
    const port = 4173;
    const preview = spawn(
        process.execPath,
        [path.join(FRONTEND_DIR, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(port), '--host', '127.0.0.1', '--strictPort'],
        { cwd: FRONTEND_DIR, stdio: ['ignore', 'pipe', 'pipe'] }
    );

    try {
        const baseUrl = `http://127.0.0.1:${port}`;
        let ready = false;
        for (let i = 0; i < 30; i++) {
            try {
                const res = await fetch(baseUrl);
                if (res.status === 200) {
                    ready = true;
                    break;
                }
            } catch {}
            await new Promise((r) => setTimeout(r, 150));
        }
        assert.ok(ready, 'vite preview failed to respond on port 4173');

        const routesToProbe = ['/', '/auth', '/signup', '/repo/demo', '/issue/demo'];
        const httpProbes = {};
        for (const r of routesToProbe) {
            const res = await fetch(`${baseUrl}${r}`);
            const html = await res.text();
            assert.equal(res.status, 200);
            assert.ok(html.includes('<div id="root"></div>'));
            httpProbes[r] = res.status;
        }

        const assetsDir = path.join(DIST_DIR, 'assets');
        const assetFiles = await fs.readdir(assetsDir);
        const assetStatuses = {};
        for (const f of assetFiles) {
            const res = await fetch(`${baseUrl}/assets/${f}`);
            assert.equal(res.status, 200);
            assetStatuses[f] = res.status;
        }

        console.log(JSON.stringify({
            status: 'passed',
            routeChecks,
            authGuard: 'verified in Route.jsx (publicPaths: /auth, /signup; redirect to /auth when unauthenticated)',
            httpProbes,
            assetStatuses
        }, null, 2));
    } finally {
        preview.kill();
    }
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});

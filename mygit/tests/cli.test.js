import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_PATH = path.resolve(__dirname, '../cli.js');
const SUMMARY_PATH = path.resolve(__dirname, '../../benchmarks/mygit-test-summary.json');

let mockServer;
let mockUrl;
let tempRoot;
let fakeHome;
let workDir;

const remoteState = {
    validToken: 'valid-jwt-token',
    ownerRepoId: 'repo-123',
    pushCalls: 0,
    commits: new Map(), // commitId -> { message, date, files: Map<relPath, content> }
    unauthorizedNext: false
};

const latencies = {
    push_ms: [],
    pull_ms: [],
    revert_ms: []
};

async function runCli(args, { cwd = workDir, env = {} } = {}) {
    const start = performance.now();
    try {
        const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_PATH, ...args], {
            cwd,
            env: {
                ...process.env,
                API_URL: mockUrl,
                USERPROFILE: fakeHome,
                HOME: fakeHome,
                ...env
            }
        });
        return { code: 0, stdout, stderr, durationMs: performance.now() - start };
    } catch (err) {
        return {
            code: typeof err.code === 'number' ? err.code : 1,
            stdout: err.stdout || '',
            stderr: err.stderr || err.message,
            durationMs: performance.now() - start
        };
    }
}

describe('mygit CLI Correctness, Ignore Rules & Sync Suite', () => {
    before(async () => {
        tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'mygit-qa-'));
        fakeHome = path.join(tempRoot, 'home');
        await fs.mkdir(fakeHome, { recursive: true });

        mockServer = http.createServer(async (req, res) => {
            const url = new URL(req.url, 'http://127.0.0.1');
            const chunks = [];
            for await (const c of req) chunks.push(c);
            const rawBody = Buffer.concat(chunks).toString('utf-8');
            let body = {};
            try {
                if (rawBody) body = JSON.parse(rawBody);
            } catch {}

            const sendJson = (status, data) => {
                res.writeHead(status, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(data));
            };

            if (req.method === 'POST' && url.pathname === '/login') {
                if (body.username === 'alice' && body.password === 'pass123') {
                    return sendJson(200, { token: remoteState.validToken, userId: 'user-1' });
                }
                return sendJson(400, { message: 'Invalid credentials' });
            }

            const pushMatch = url.pathname.match(/^\/repo\/([^/]+)\/push$/);
            if (req.method === 'POST' && pushMatch) {
                remoteState.pushCalls++;
                const auth = req.headers.authorization;
                if (!auth || auth !== `Bearer ${remoteState.validToken}` || remoteState.unauthorizedNext) {
                    return sendJson(403, { message: 'Access denied. You do not own this repository.' });
                }
                const repoId = pushMatch[1];
                if (repoId !== remoteState.ownerRepoId) {
                    return sendJson(404, { message: 'Repository not found' });
                }
                const { commitId, commitMessage, files } = body;
                if (!files || !Array.isArray(files) || files.length === 0) {
                    return sendJson(400, { message: 'No files provided for push' });
                }
                const existing = remoteState.commits.get(commitId) || {
                    message: commitMessage || 'CLI Commit',
                    date: new Date().toISOString(),
                    files: new Map()
                };
                for (const f of files) {
                    existing.files.set(f.path, f.content);
                }
                remoteState.commits.set(commitId, existing);
                return sendJson(200, { message: 'Pushed', commitId, filesCount: files.length });
            }

            const s3ListMatch = url.pathname.match(/^\/repo\/([^/]+)\/s3-files$/);
            if (req.method === 'GET' && s3ListMatch) {
                const repoId = s3ListMatch[1];
                const files = [];
                for (const [commitId, c] of remoteState.commits.entries()) {
                    for (const [relPath, content] of c.files.entries()) {
                        files.push({
                            key: `repos/${repoId}/commits/${commitId}/${relPath}`,
                            name: relPath,
                            commitId,
                            size: Buffer.byteLength(content, 'utf-8')
                        });
                    }
                }
                return sendJson(200, { files });
            }

            if (req.method === 'GET' && url.pathname === '/repo/s3-content') {
                const key = url.searchParams.get('key') || '';
                const parts = key.split('/');
                const cIdx = parts.indexOf('commits') + 1;
                const commitId = parts[cIdx];
                const relPath = parts.slice(cIdx + 1).join('/');
                const commit = remoteState.commits.get(commitId);
                if (!commit || !commit.files.has(relPath)) {
                    return sendJson(404, { message: 'File not found' });
                }
                return sendJson(200, { key, content: commit.files.get(relPath) });
            }

            return sendJson(404, { message: 'Not found' });
        });

        await new Promise((resolve) => {
            mockServer.listen(0, '127.0.0.1', () => {
                const { port } = mockServer.address();
                mockUrl = `http://127.0.0.1:${port}`;
                resolve();
            });
        });
    });

    after(async () => {
        await new Promise((resolve) => mockServer.close(resolve));
        await fs.rm(tempRoot, { recursive: true, force: true });

        const avg = (arr) => (arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : 0);
        await fs.writeFile(
            SUMMARY_PATH,
            JSON.stringify(
                {
                    suite: 'mygit/tests/cli.test.js',
                    command: 'npm test',
                    fixtures: {
                        temp_repos_created: 7,
                        ignore_rules_checked: ['DEFAULT_IGNORE_NAMES', 'DEFAULT_IGNORE_EXTS', '.gitignore', '.mygitignore_gap']
                    },
                    latency_ms: {
                        push_avg: avg(latencies.push_ms),
                        pull_avg: avg(latencies.pull_ms),
                        revert_avg: avg(latencies.revert_ms)
                    }
                },
                null,
                2
            )
        );
    });

    beforeEach(async () => {
        workDir = await fs.mkdtemp(path.join(tempRoot, 'repo-'));
        remoteState.pushCalls = 0;
        remoteState.commits.clear();
        remoteState.unauthorizedNext = false;
        await fs.rm(path.join(fakeHome, '.mygit'), { recursive: true, force: true });
    });

    it('init creates .mygit structure, config.json, and HEAD', async () => {
        const res = await runCli(['init', remoteState.ownerRepoId]);
        assert.equal(res.code, 0);
        const cfg = JSON.parse(await fs.readFile(path.join(workDir, '.mygit', 'config.json'), 'utf-8'));
        const head = JSON.parse(await fs.readFile(path.join(workDir, '.mygit', 'HEAD'), 'utf-8'));
        assert.equal(cfg.repoId, remoteState.ownerRepoId);
        assert.equal(cfg.apiUrl, mockUrl);
        assert.equal(head.current, null);
        assert.equal(head.branch, 'main');
    });

    it('login saves global credentials and rejects invalid passwords', async () => {
        const bad = await runCli(['login', 'alice', 'wrong']);
        assert.equal(bad.code, 1);

        const ok = await runCli(['login', 'alice', 'pass123']);
        assert.equal(ok.code, 0);
        const cred = JSON.parse(await fs.readFile(path.join(fakeHome, '.mygit', 'credentials.json'), 'utf-8'));
        assert.equal(cred.token, remoteState.validToken);
        assert.equal(cred.username, 'alice');
    });

    it('add respects .gitignore and default ignore rules (and documents .mygitignore is not loaded)', async () => {
        await runCli(['init', remoteState.ownerRepoId]);
        await fs.writeFile(path.join(workDir, '.gitignore'), 'secret.txt\nignored_dir/\n*.bak\n');
        await fs.writeFile(path.join(workDir, '.mygitignore'), 'should_be_ignored_if_supported.txt\n');
        await fs.writeFile(path.join(workDir, 'app.js'), 'console.log("ok");');
        await fs.writeFile(path.join(workDir, 'secret.txt'), 'secret');
        await fs.writeFile(path.join(workDir, 'old.bak'), 'backup');
        await fs.writeFile(path.join(workDir, 'debug.log'), 'log');
        await fs.writeFile(path.join(workDir, 'should_be_ignored_if_supported.txt'), 'data');
        await fs.mkdir(path.join(workDir, 'node_modules', 'pkg'), { recursive: true });
        await fs.writeFile(path.join(workDir, 'node_modules', 'pkg', 'index.js'), 'x');
        await fs.mkdir(path.join(workDir, 'ignored_dir'), { recursive: true });
        await fs.writeFile(path.join(workDir, 'ignored_dir', 'a.txt'), 'y');

        const addRes = await runCli(['add', '.']);
        assert.equal(addRes.code, 0);

        const index = JSON.parse(await fs.readFile(path.join(workDir, '.mygit', 'index.json'), 'utf-8'));
        assert.ok(index.staged.includes('app.js'));
        assert.ok(!index.staged.includes('secret.txt'));
        assert.ok(!index.staged.includes('old.bak'));
        assert.ok(!index.staged.includes('debug.log'));
        assert.ok(!index.staged.some((p) => p.includes('node_modules')));
        assert.ok(!index.staged.some((p) => p.includes('ignored_dir')));
        // Verified behavior: ignore.js only reads .gitignore, not .mygitignore
        assert.ok(index.staged.includes('should_be_ignored_if_supported.txt'));
    });

    it('commit creates snapshot, updates HEAD parent chain, and clears staging', async () => {
        await runCli(['init', remoteState.ownerRepoId]);
        await fs.writeFile(path.join(workDir, 'a.txt'), 'v1');
        await runCli(['add', 'a.txt']);
        const c1 = await runCli(['commit', 'First']);
        assert.equal(c1.code, 0);

        const head1 = JSON.parse(await fs.readFile(path.join(workDir, '.mygit', 'HEAD'), 'utf-8'));
        assert.ok(head1.current);

        await fs.writeFile(path.join(workDir, 'a.txt'), 'v2');
        await runCli(['add', 'a.txt']);
        const c2 = await runCli(['commit', 'Second']);
        assert.equal(c2.code, 0);

        const head2 = JSON.parse(await fs.readFile(path.join(workDir, '.mygit', 'HEAD'), 'utf-8'));
        const meta2 = JSON.parse(
            await fs.readFile(path.join(workDir, '.mygit', 'commits', head2.current, 'commit.json'), 'utf-8')
        );
        assert.equal(meta2.parent, head1.current);
        assert.equal(meta2.message, 'Second');
    });

    it('push uploads commits, handles duplicate-push idempotently, and fails on unauthorized token', async () => {
        await runCli(['init', remoteState.ownerRepoId]);
        await runCli(['login', 'alice', 'pass123']);
        await fs.writeFile(path.join(workDir, 'index.js'), 'export const x = 1;');
        await runCli(['add', 'index.js']);
        await runCli(['commit', 'Push test']);

        // Unauthorized push fails with exit code 1 and does not record push-track.json
        remoteState.unauthorizedNext = true;
        const unauthPush = await runCli(['push']);
        assert.equal(unauthPush.code, 1);
        remoteState.unauthorizedNext = false;

        // Authorized push succeeds
        const push1 = await runCli(['push']);
        assert.equal(push1.code, 0);
        latencies.push_ms.push(push1.durationMs);
        assert.equal(remoteState.pushCalls, 2);
        assert.equal(remoteState.commits.size, 1);

        // Duplicate push is a no-op
        const callsBefore = remoteState.pushCalls;
        const push2 = await runCli(['push']);
        assert.equal(push2.code, 0);
        assert.match(push2.stdout, /Everything up to date/);
        assert.equal(remoteState.pushCalls, callsBefore);
    });

    it('pull fetches remote commits and overwrites conflicting local file', async () => {
        // Seed remote with a pushed commit
        remoteState.commits.set('remote-c1', {
            message: 'Remote commit',
            date: new Date().toISOString(),
            files: new Map([['file.txt', 'remote-version']])
        });

        await runCli(['init', remoteState.ownerRepoId]);
        await runCli(['login', 'alice', 'pass123']);
        await fs.writeFile(path.join(workDir, 'file.txt'), 'local-conflicting-edit');

        const pullRes = await runCli(['pull']);
        assert.equal(pullRes.code, 0);
        latencies.pull_ms.push(pullRes.durationMs);

        // Note: pull requires commit.json in commits dir to checkout latest; verify remote file downloaded into commits/
        const downloaded = await fs.readFile(
            path.join(workDir, '.mygit', 'commits', 'remote-c1', 'file.txt'),
            'utf-8'
        );
        assert.equal(downloaded, 'remote-version');

        // Also test full checkout when commit.json is present locally (conflict overwrite)
        await fs.writeFile(
            path.join(workDir, '.mygit', 'commits', 'remote-c1', 'commit.json'),
            JSON.stringify({ id: 'remote-c1', date: new Date().toISOString() })
        );
        const pullCheckout = await runCli(['pull']);
        assert.equal(pullCheckout.code, 0);
        const workingContent = await fs.readFile(path.join(workDir, 'file.txt'), 'utf-8');
        assert.equal(workingContent, 'remote-version');
    });

    it('revert restores working tree to earlier commit and clean resets repo state', async () => {
        await runCli(['init', remoteState.ownerRepoId]);
        await fs.writeFile(path.join(workDir, 'state.txt'), 'version-1');
        await runCli(['add', 'state.txt']);
        await runCli(['commit', 'v1']);
        const head1 = JSON.parse(await fs.readFile(path.join(workDir, '.mygit', 'HEAD'), 'utf-8'));

        await fs.writeFile(path.join(workDir, 'state.txt'), 'version-2');
        await runCli(['add', 'state.txt']);
        await runCli(['commit', 'v2']);

        const revRes = await runCli(['revert', head1.current]);
        assert.equal(revRes.code, 0);
        latencies.revert_ms.push(revRes.durationMs);

        assert.equal(await fs.readFile(path.join(workDir, 'state.txt'), 'utf-8'), 'version-1');
        const headAfter = JSON.parse(await fs.readFile(path.join(workDir, '.mygit', 'HEAD'), 'utf-8'));
        assert.equal(headAfter.current, head1.current);

        const cleanRes = await runCli(['clean']);
        assert.equal(cleanRes.code, 0);
        const headClean = JSON.parse(await fs.readFile(path.join(workDir, '.mygit', 'HEAD'), 'utf-8'));
        assert.equal(headClean.current, null);
        const commitsLeft = await fs.readdir(path.join(workDir, '.mygit', 'commits'));
        assert.equal(commitsLeft.length, 0);
    });
});

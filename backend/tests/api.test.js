import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET_KEY = 'qa-test-jwt-secret-key';

import { installInMemoryMocks } from './helpers/mockStore.js';
import { mainrouter } from '../routes/main.route.js';

let server;
let baseUrl;
let store;

async function api(path, { method = 'GET', token = null, body = null } = {}) {
    const headers = {};
    if (body !== null) headers['Content-Type'] = 'application/json';
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined
    });

    const text = await res.text();
    let json = null;
    try {
        json = JSON.parse(text);
    } catch {
        json = text;
    }
    return { status: res.status, data: json };
}

async function createUser(username, email, password = 'Password123!') {
    const res = await api('/signup', {
        method: 'POST',
        body: { username, email, password }
    });
    assert.equal(res.status, 201);
    return res.data;
}

describe('Backend API, Auth, RBAC & Ownership Integration Suite', () => {
    before(async () => {
        store = installInMemoryMocks();
        const app = express();
        app.use(express.json({ limit: '50mb' }));
        app.use(express.urlencoded({ limit: '50mb', extended: true }));
        app.use('/', mainrouter);

        await new Promise((resolve) => {
            server = http.createServer(app);
            server.listen(0, '127.0.0.1', () => {
                const { port } = server.address();
                baseUrl = `http://127.0.0.1:${port}`;
                resolve();
            });
        });
    });

    after(async () => {
        await new Promise((resolve) => server.close(resolve));
    });

    beforeEach(() => {
        store.reset();
    });

    describe('Auth Middleware & User Routes', () => {
        it('rejects missing, malformed, and invalid/expired Bearer tokens with 401', async () => {
            const noHeader = await api('/getProfile/123');
            assert.equal(noHeader.status, 401);

            const badScheme = await api('/getProfile/123', { token: '' });
            assert.equal(badScheme.status, 401);

            const malformedRes = await fetch(`${baseUrl}/getProfile/123`, {
                headers: { Authorization: 'Basic abc123' }
            });
            assert.equal(malformedRes.status, 401);

            const invalidJwt = await api('/getProfile/123', { token: 'not.a.valid.jwt' });
            assert.equal(invalidJwt.status, 401);

            const expiredJwt = jwt.sign({ id: 'abc' }, process.env.JWT_SECRET_KEY, { expiresIn: '-1s' });
            const expiredRes = await api('/getProfile/123', { token: expiredJwt });
            assert.equal(expiredRes.status, 401);
        });

        it('[security] validates signup fields, prevents duplicates, and strips password from profile', async () => {
            const missing = await api('/signup', { method: 'POST', body: { username: 'alice' } });
            assert.equal(missing.status, 400);

            const alice = await createUser('alice', 'alice@example.com');
            assert.ok(alice.token);
            assert.ok(alice.userId);

            const dup = await api('/signup', {
                method: 'POST',
                body: { username: 'alice', email: 'other@example.com', password: 'Password123!' }
            });
            assert.equal(dup.status, 400);

            const profile = await api(`/getProfile/${alice.userId}`, { token: alice.token });
            assert.equal(profile.status, 200);
            assert.equal(profile.data.username, 'alice');
            assert.equal(profile.data.password, undefined);
        });

        it('handles login validation, invalid credentials, and successful login', async () => {
            await createUser('bob', 'bob@example.com', 'Secret123!');

            const missing = await api('/login', { method: 'POST', body: { username: 'bob' } });
            assert.equal(missing.status, 400);

            const wrongPass = await api('/login', {
                method: 'POST',
                body: { username: 'bob', password: 'WrongPassword' }
            });
            assert.equal(wrongPass.status, 400);

            const ok = await api('/login', {
                method: 'POST',
                body: { username: 'bob', password: 'Secret123!' }
            });
            assert.equal(ok.status, 200);
            assert.ok(ok.data.token);
        });

        it('enforces selfOnly RBAC on profile update and delete', async () => {
            const alice = await createUser('alice', 'alice@example.com');
            const bob = await createUser('bob', 'bob@example.com');

            const forbiddenUpdate = await api(`/updateProfile/${alice.userId}`, {
                method: 'PUT',
                token: bob.token,
                body: { email: 'hacked@example.com' }
            });
            assert.equal(forbiddenUpdate.status, 403);

            const dupEmail = await api(`/updateProfile/${alice.userId}`, {
                method: 'PUT',
                token: alice.token,
                body: { email: 'bob@example.com' }
            });
            assert.equal(dupEmail.status, 400);

            const ownUpdate = await api(`/updateProfile/${alice.userId}`, {
                method: 'PUT',
                token: alice.token,
                body: { email: 'alice.new@example.com' }
            });
            assert.equal(ownUpdate.status, 200);
            assert.equal(ownUpdate.data.email, 'alice.new@example.com');

            const passUpdate = await api(`/updateProfile/${alice.userId}`, {
                method: 'PUT',
                token: alice.token,
                body: { password: 'NewPassword123!' }
            });
            assert.equal(passUpdate.status, 200);

            const forbiddenDelete = await api(`/deleteProfile/${alice.userId}`, {
                method: 'DELETE',
                token: bob.token
            });
            assert.equal(forbiddenDelete.status, 403);

            const ownDelete = await api(`/deleteProfile/${alice.userId}`, {
                method: 'DELETE',
                token: alice.token
            });
            assert.equal(ownDelete.status, 200);

            const afterDelete = await api(`/getProfile/${alice.userId}`, { token: bob.token });
            assert.equal(afterDelete.status, 404);
        });

        it('supports follow/unfollow toggle, pagination, and user activity map', async () => {
            const alice = await createUser('alice', 'alice@example.com');
            const bob = await createUser('bob', 'bob@example.com');

            const selfFollow = await api(`/user/follow/${alice.userId}`, {
                method: 'POST',
                token: alice.token
            });
            assert.equal(selfFollow.status, 400);

            const follow = await api(`/user/follow/${bob.userId}`, {
                method: 'POST',
                token: alice.token
            });
            assert.equal(follow.status, 200);
            assert.equal(follow.data.isFollowing, true);

            const unfollow = await api(`/user/follow/${bob.userId}`, {
                method: 'POST',
                token: alice.token
            });
            assert.equal(unfollow.status, 200);
            assert.equal(unfollow.data.isFollowing, false);

            const allUsers = await api('/allUsers?page=1&limit=1');
            assert.equal(allUsers.status, 200);
            assert.equal(allUsers.data.length, 1);

            await api('/repo/create', {
                method: 'POST',
                token: alice.token,
                body: { name: 'act-repo', visibility: true }
            });
            const activity = await api(`/user/activity/${alice.userId}`);
            assert.equal(activity.status, 200);
            const totalActs = Object.values(activity.data.activityMap).reduce((a, b) => a + b, 0);
            assert.equal(totalActs, 1);
        });
    });

    describe('Repository CRUD, Visibility, S3 Push & Ownership RBAC', () => {
        it('validates repo creation and enforces unique repo name per owner', async () => {
            const alice = await createUser('alice', 'alice@example.com');

            const unauth = await api('/repo/create', { method: 'POST', body: { name: 'r1' } });
            assert.equal(unauth.status, 401);

            const missingName = await api('/repo/create', {
                method: 'POST',
                token: alice.token,
                body: { description: 'no name' }
            });
            assert.equal(missingName.status, 400);

            const created = await api('/repo/create', {
                method: 'POST',
                token: alice.token,
                body: { name: 'demo-repo', description: 'test', visibility: true }
            });
            assert.equal(created.status, 201);

            const dup = await api('/repo/create', {
                method: 'POST',
                token: alice.token,
                body: { name: 'demo-repo' }
            });
            assert.equal(dup.status, 400);
        });

        it('isolates private repos from unauthenticated users and non-owners', async () => {
            const alice = await createUser('alice', 'alice@example.com');
            const bob = await createUser('bob', 'bob@example.com');

            const pub = await api('/repo/create', {
                method: 'POST',
                token: alice.token,
                body: { name: 'public-repo', visibility: true }
            });
            const priv = await api('/repo/create', {
                method: 'POST',
                token: alice.token,
                body: { name: 'private-repo', visibility: false }
            });
            const privId = priv.data.repository._id;

            const all = await api('/repo/all');
            assert.equal(all.status, 200);
            assert.equal(all.data.length, 1);
            assert.equal(all.data[0].name, 'public-repo');

            assert.equal((await api(`/repo/${privId}`)).status, 404);
            assert.equal((await api(`/repo/${privId}`, { token: bob.token })).status, 404);
            assert.equal((await api(`/repo/${privId}`, { token: alice.token })).status, 200);

            assert.equal((await api('/repo/name/private-repo', { token: bob.token })).status, 404);
            assert.equal((await api('/repo/name/private-repo', { token: alice.token })).status, 200);

            const bobView = await api(`/repo/user/${alice.userId}`, { token: bob.token });
            assert.equal(bobView.data.repositories.length, 1);

            const ownerView = await api(`/repo/user/${alice.userId}`, { token: alice.token });
            assert.equal(ownerView.data.repositories.length, 2);
            assert.ok(pub.data.repository._id);
        });

        it('enforces authorizeOwner on update, toggle, push, and delete + S3 lifecycle', async () => {
            const alice = await createUser('alice', 'alice@example.com');
            const bob = await createUser('bob', 'bob@example.com');

            const created = await api('/repo/create', {
                method: 'POST',
                token: alice.token,
                body: { name: 's3-repo', visibility: true }
            });
            const repoId = created.data.repository._id;

            // Non-owner blocked
            assert.equal((await api(`/repo/update/${repoId}`, {
                method: 'PUT', token: bob.token, body: { description: 'hijack' }
            })).status, 403);
            assert.equal((await api(`/repo/toggle/${repoId}`, {
                method: 'PATCH', token: bob.token
            })).status, 403);
            assert.equal((await api(`/repo/${repoId}/push`, {
                method: 'POST', token: bob.token, body: { files: [{ path: 'a.txt', content: 'x' }] }
            })).status, 403);
            assert.equal((await api(`/repo/delete/${repoId}`, {
                method: 'DELETE', token: bob.token
            })).status, 403);

            // Empty files validation
            assert.equal((await api(`/repo/${repoId}/push`, {
                method: 'POST', token: alice.token, body: { files: [] }
            })).status, 400);

            // Owner push -> S3 objects & repository.content updated
            const pushRes = await api(`/repo/${repoId}/push`, {
                method: 'POST',
                token: alice.token,
                body: {
                    commitId: 'c1',
                    commitMessage: 'Initial commit',
                    files: [
                        { path: 'src/index.js', content: 'console.log(1);' },
                        { path: 'README.md', content: '# Demo' }
                    ]
                }
            });
            assert.equal(pushRes.status, 200);
            assert.equal(pushRes.data.filesCount, 2);

            const s3List = await api(`/repo/${repoId}/s3-files`);
            assert.equal(s3List.status, 200);
            assert.equal(s3List.data.files.length, 2);

            const missingKey = await api('/repo/s3-content');
            assert.equal(missingKey.status, 400);

            const fileContent = await api(
                `/repo/s3-content?key=${encodeURIComponent(`repos/${repoId}/commits/c1/src/index.js`)}`
            );
            assert.equal(fileContent.status, 200);
            assert.equal(fileContent.data.content, 'console.log(1);');

            // Toggle visibility to private -> S3 content blocked for non-owner
            const toggled = await api(`/repo/toggle/${repoId}`, { method: 'PATCH', token: alice.token });
            assert.equal(toggled.status, 200);
            assert.equal(toggled.data.repository.visibility, false);

            const privS3 = await api(
                `/repo/s3-content?key=${encodeURIComponent(`repos/${repoId}/commits/c1/src/index.js`)}`,
                { token: bob.token }
            );
            assert.equal(privS3.status, 403);

            const privS3ListUnauth = await api(`/repo/${repoId}/s3-files`);
            assert.equal(privS3ListUnauth.status, 404);
            const privS3ListOwner = await api(`/repo/${repoId}/s3-files`, { token: alice.token });
            assert.equal(privS3ListOwner.status, 200);

            // Update & Delete cleanup
            const updated = await api(`/repo/update/${repoId}`, {
                method: 'PUT', token: alice.token, body: { description: 'updated desc' }
            });
            assert.equal(updated.status, 200);

            const deleted = await api(`/repo/delete/${repoId}`, { method: 'DELETE', token: alice.token });
            assert.equal(deleted.status, 200);
            assert.equal(store.s3Objects.size, 0);
        });
    });

    describe('Issue CRUD & authorizeIssueAuthor RBAC', () => {
        it('allows issue author and repo owner to modify/delete, blocks unrelated users', async () => {
            const owner = await createUser('owner', 'owner@example.com');
            const author = await createUser('author', 'author@example.com');
            const outsider = await createUser('outsider', 'outsider@example.com');

            const repoRes = await api('/repo/create', {
                method: 'POST',
                token: owner.token,
                body: { name: 'issue-repo', visibility: true }
            });
            const repoId = repoRes.data.repository._id;

            const missingTitle = await api(`/issue/create/${repoId}`, {
                method: 'POST',
                token: author.token,
                body: { description: 'missing title' }
            });
            assert.equal(missingTitle.status, 400);

            const created = await api(`/issue/create/${repoId}`, {
                method: 'POST',
                token: author.token,
                body: { title: 'Bug report', description: 'Steps to repro' }
            });
            assert.equal(created.status, 201);
            const issueId = created.data.issue._id;

            const list = await api(`/issue/all/${repoId}`);
            assert.equal(list.status, 200);
            assert.equal(list.data.length, 1);

            const detail = await api(`/issue/${issueId}`);
            assert.equal(detail.status, 200);
            assert.equal(detail.data.title, 'Bug report');

            // Outsider blocked
            assert.equal((await api(`/issue/update/${issueId}`, {
                method: 'PUT', token: outsider.token, body: { status: 'closed' }
            })).status, 403);
            assert.equal((await api(`/issue/delete/${issueId}`, {
                method: 'DELETE', token: outsider.token
            })).status, 403);

            // Author can update
            const authorUpdate = await api(`/issue/update/${issueId}`, {
                method: 'PUT', token: author.token, body: { status: 'closed' }
            });
            assert.equal(authorUpdate.status, 200);
            assert.equal(authorUpdate.data.status, 'closed');

            // Repo owner can delete
            const ownerDelete = await api(`/issue/delete/${issueId}`, {
                method: 'DELETE', token: owner.token
            });
            assert.equal(ownerDelete.status, 200);
            assert.equal((await api(`/issue/${issueId}`)).status, 404);
        });
    });
});

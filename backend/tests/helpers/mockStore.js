import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import User from '../../models/user.model.js';
import Repository from '../../models/repo.model.js';
import Issue from '../../models/issue.model.js';
import { s3 } from '../../config/aws-config.js';

function newObjectId() {
    return crypto.randomBytes(12).toString('hex');
}

function toIdString(val) {
    if (!val) return null;
    if (typeof val === 'string') return val;
    if (val._id) return val._id.toString();
    return val.toString();
}

function matchesQuery(doc, query = {}) {
    for (const [key, cond] of Object.entries(query)) {
        if (key === '$or' && Array.isArray(cond)) {
            if (!cond.some((sub) => matchesQuery(doc, sub))) return false;
            continue;
        }
        const val = doc[key];
        if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof RegExp)) {
            if ('$ne' in cond) {
                if (toIdString(val) === toIdString(cond.$ne)) return false;
            }
            if ('$in' in cond) {
                const set = cond.$in.map(toIdString);
                if (Array.isArray(val)) {
                    if (!val.some((item) => set.includes(toIdString(item)))) return false;
                } else if (!set.includes(toIdString(val))) {
                    return false;
                }
            }
            continue;
        }
        if (Array.isArray(val)) {
            if (!val.some((item) => toIdString(item) === toIdString(cond))) return false;
        } else if (toIdString(val) !== toIdString(cond)) {
            return false;
        }
    }
    return true;
}

function createQuery(executeFn, isArray = false) {
    const state = {
        skipCount: 0,
        limitCount: null,
        populates: [],
        selectFields: null
    };

    const queryObj = {
        skip(n) {
            state.skipCount = n;
            return queryObj;
        },
        limit(n) {
            state.limitCount = n;
            return queryObj;
        },
        populate(field) {
            state.populates.push(field);
            return queryObj;
        },
        select(fields) {
            state.selectFields = fields;
            return queryObj;
        },
        then(resolve, reject) {
            return Promise.resolve()
                .then(() => executeFn(state))
                .then((res) => {
                    if (isArray && Array.isArray(res)) {
                        let out = res.slice(state.skipCount);
                        if (state.limitCount !== null) {
                            out = out.slice(0, state.limitCount);
                        }
                        return out;
                    }
                    return res;
                })
                .then(resolve, reject);
        }
    };
    return queryObj;
}

export function installInMemoryMocks() {
    const users = new Map();
    const repos = new Map();
    const issues = new Map();
    const s3Objects = new Map();

    const makeUserDoc = (data) => {
        const doc = {
            _id: data._id || newObjectId(),
            username: data.username,
            email: data.email,
            password: data.password,
            repositories: data.repositories ? [...data.repositories] : [],
            followedUsers: data.followedUsers ? [...data.followedUsers] : [],
            starRepos: data.starRepos ? [...data.starRepos] : [],
            createdAt: data.createdAt || new Date(),
            updatedAt: new Date(),
            async comparePassword(candidate) {
                return bcrypt.compare(candidate, this.password);
            },
            toObject() {
                const clone = { ...this };
                delete clone.comparePassword;
                delete clone.toObject;
                delete clone.toJSON;
                delete clone.save;
                return clone;
            },
            toJSON() {
                const obj = this.toObject();
                delete obj.password;
                return obj;
            },
            async save() {
                if (!this.password.startsWith('$2')) {
                    const salt = await bcrypt.genSalt(4); // fast salt for tests
                    this.password = await bcrypt.hash(this.password, salt);
                }
                this.updatedAt = new Date();
                users.set(this._id.toString(), this);
                return this;
            }
        };
        return doc;
    };

    const makeRepoDoc = (data) => {
        const doc = {
            _id: data._id || newObjectId(),
            name: data.name,
            description: data.description ?? '',
            content: data.content ? [...data.content] : [],
            visibility: data.visibility !== undefined ? data.visibility : true,
            owner: data.owner,
            issues: data.issues ? [...data.issues] : [],
            createdAt: data.createdAt || new Date(),
            updatedAt: new Date(),
            toJSON() {
                const clone = { ...this };
                delete clone.toJSON;
                delete clone.save;
                return clone;
            },
            async save() {
                for (const existing of repos.values()) {
                    if (
                        existing._id.toString() !== this._id.toString() &&
                        existing.name === this.name &&
                        toIdString(existing.owner) === toIdString(this.owner)
                    ) {
                        const err = new Error('Duplicate repo name for owner');
                        err.code = 11000;
                        throw err;
                    }
                }
                this.updatedAt = new Date();
                repos.set(this._id.toString(), this);
                return this;
            }
        };
        return doc;
    };

    const makeIssueDoc = (data) => {
        const doc = {
            _id: data._id || newObjectId(),
            title: data.title,
            description: data.description,
            status: data.status || 'open',
            repository: data.repository,
            author: data.author,
            createdAt: data.createdAt || new Date(),
            updatedAt: new Date(),
            toJSON() {
                const clone = { ...this };
                delete clone.toJSON;
                delete clone.save;
                return clone;
            },
            async save() {
                this.updatedAt = new Date();
                issues.set(this._id.toString(), this);
                return this;
            }
        };
        return doc;
    };

    const populateRepo = (repo, populates) => {
        if (!repo) return null;
        const copy = { ...repo, toJSON: repo.toJSON, save: repo.save };
        if (populates.includes('owner')) {
            const ownerDoc = users.get(toIdString(repo.owner));
            copy.owner = ownerDoc ? ownerDoc.toJSON() : repo.owner;
        }
        if (populates.includes('issues')) {
            copy.issues = (repo.issues || [])
                .map((id) => issues.get(toIdString(id)))
                .filter(Boolean);
        }
        return copy;
    };

    const populateIssue = (issue, populates) => {
        if (!issue) return null;
        const copy = { ...issue, toJSON: issue.toJSON, save: issue.save };
        if (populates.includes('author')) {
            const authorDoc = users.get(toIdString(issue.author));
            copy.author = authorDoc ? authorDoc.toJSON() : issue.author;
        }
        return copy;
    };

    // Patch User static & prototype methods
    User.prototype.save = async function () {
        const doc = makeUserDoc({
            _id: this._id?.toString(),
            username: this.username,
            email: this.email,
            password: this.password,
            repositories: this.repositories,
            followedUsers: this.followedUsers,
            starRepos: this.starRepos
        });
        await doc.save();
        this._id = doc._id;
        return doc;
    };
    User.find = (query = {}) =>
        createQuery((state) => {
            const list = [...users.values()].filter((u) => matchesQuery(u, query));
            if (state.selectFields) {
                const fields = state.selectFields.split(/\s+/);
                return list.map((u) => {
                    const out = {};
                    for (const f of fields) out[f] = u[f];
                    return out;
                });
            }
            return list;
        }, true);
    User.findOne = (query = {}) =>
        createQuery(() => [...users.values()].find((u) => matchesQuery(u, query)) || null);
    User.findById = (id) =>
        createQuery(() => users.get(toIdString(id)) || null);
    User.findByIdAndUpdate = async (id, update) => {
        const doc = users.get(toIdString(id));
        if (!doc) return null;
        if (update.$set) Object.assign(doc, update.$set);
        if (update.$push) {
            for (const [k, v] of Object.entries(update.$push)) {
                doc[k] = doc[k] || [];
                doc[k].push(v);
            }
        }
        if (update.$pull) {
            for (const [k, v] of Object.entries(update.$pull)) {
                doc[k] = (doc[k] || []).filter((item) => toIdString(item) !== toIdString(v));
            }
        }
        doc.updatedAt = new Date();
        return doc;
    };
    User.findByIdAndDelete = async (id) => {
        const key = toIdString(id);
        const doc = users.get(key) || null;
        if (doc) users.delete(key);
        return doc;
    };
    User.updateMany = async (query, update) => {
        for (const doc of users.values()) {
            if (!matchesQuery(doc, query)) continue;
            if (update.$pull) {
                for (const [k, cond] of Object.entries(update.$pull)) {
                    if (cond && typeof cond === 'object' && '$in' in cond) {
                        const set = cond.$in.map(toIdString);
                        doc[k] = (doc[k] || []).filter((item) => !set.includes(toIdString(item)));
                    } else {
                        doc[k] = (doc[k] || []).filter((item) => toIdString(item) !== toIdString(cond));
                    }
                }
            }
        }
    };

    // Patch Repository static & prototype methods
    Repository.prototype.save = async function () {
        const doc = makeRepoDoc({
            _id: this._id?.toString(),
            name: this.name,
            description: this.description,
            content: this.content,
            visibility: this.visibility,
            owner: this.owner,
            issues: this.issues
        });
        await doc.save();
        this._id = doc._id;
        return doc;
    };
    Repository.find = (query = {}) =>
        createQuery((state) => {
            const list = [...repos.values()].filter((r) => matchesQuery(r, query));
            return list.map((r) => populateRepo(r, state.populates));
        }, true);
    Repository.findOne = (query = {}) =>
        createQuery((state) => {
            const found = [...repos.values()].find((r) => matchesQuery(r, query)) || null;
            return populateRepo(found, state.populates);
        });
    Repository.findById = (id) =>
        createQuery((state) => {
            const found = repos.get(toIdString(id)) || null;
            return populateRepo(found, state.populates);
        });
    Repository.findByIdAndUpdate = async (id, update) => {
        const doc = repos.get(toIdString(id));
        if (!doc) return null;
        if (update.$push) {
            for (const [k, v] of Object.entries(update.$push)) {
                doc[k] = doc[k] || [];
                doc[k].push(v);
            }
        }
        if (update.$pull) {
            for (const [k, v] of Object.entries(update.$pull)) {
                doc[k] = (doc[k] || []).filter((item) => toIdString(item) !== toIdString(v));
            }
        }
        return doc;
    };
    Repository.findByIdAndDelete = async (id) => {
        const key = toIdString(id);
        const doc = repos.get(key) || null;
        if (doc) repos.delete(key);
        return doc;
    };
    Repository.deleteMany = async (query = {}) => {
        for (const [k, doc] of repos.entries()) {
            if (matchesQuery(doc, query)) repos.delete(k);
        }
    };

    // Patch Issue static & prototype methods
    Issue.prototype.save = async function () {
        const doc = makeIssueDoc({
            _id: this._id?.toString(),
            title: this.title,
            description: this.description,
            status: this.status,
            repository: this.repository,
            author: this.author
        });
        await doc.save();
        this._id = doc._id;
        return doc;
    };
    Issue.find = (query = {}) =>
        createQuery((state) => {
            const list = [...issues.values()].filter((i) => matchesQuery(i, query));
            return list.map((i) => populateIssue(i, state.populates));
        }, true);
    Issue.findById = (id) =>
        createQuery((state) => {
            const found = issues.get(toIdString(id)) || null;
            return populateIssue(found, state.populates);
        });
    Issue.findByIdAndDelete = async (id) => {
        const key = toIdString(id);
        const doc = issues.get(key) || null;
        if (doc) issues.delete(key);
        return doc;
    };
    Issue.deleteMany = async (query = {}) => {
        for (const [k, doc] of issues.entries()) {
            if (matchesQuery(doc, query)) issues.delete(k);
        }
    };

    // Patch S3 client send
    s3.send = async (command) => {
        const name = command.constructor?.name;
        const input = command.input || {};
        if (name === 'PutObjectCommand') {
            const bodyBuf = Buffer.isBuffer(input.Body)
                ? input.Body
                : Buffer.from(String(input.Body ?? ''), 'utf-8');
            s3Objects.set(input.Key, {
                Body: bodyBuf,
                Size: bodyBuf.length,
                LastModified: new Date()
            });
            return { ETag: '"mock-etag"' };
        }
        if (name === 'ListObjectsV2Command') {
            const prefix = input.Prefix || '';
            const Contents = [];
            for (const [Key, obj] of s3Objects.entries()) {
                if (Key.startsWith(prefix)) {
                    Contents.push({ Key, Size: obj.Size, LastModified: obj.LastModified });
                }
            }
            return { Contents };
        }
        if (name === 'GetObjectCommand') {
            const obj = s3Objects.get(input.Key);
            if (!obj) {
                const err = new Error(`NoSuchKey: ${input.Key}`);
                err.name = 'NoSuchKey';
                throw err;
            }
            return {
                Body: (async function* () {
                    yield obj.Body;
                })()
            };
        }
        if (name === 'DeleteObjectsCommand') {
            const toDelete = input.Delete?.Objects || [];
            for (const item of toDelete) {
                s3Objects.delete(item.Key);
            }
            return { Deleted: toDelete };
        }
        throw new Error(`Unsupported S3 command in mock: ${name}`);
    };

    return {
        users,
        repos,
        issues,
        s3Objects,
        reset() {
            users.clear();
            repos.clear();
            issues.clear();
            s3Objects.clear();
        }
    };
}

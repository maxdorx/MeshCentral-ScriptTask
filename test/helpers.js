'use strict';

// A small in-memory collection with the queries db.js uses, and a MeshCentral around the plugin.
const same = (a, b) => (a == null && b == null) || String(a) === String(b) && typeof a === typeof b;
const has = (doc, key) => doc[key] !== undefined;
function field(doc, key, want) {
    const value = doc[key];
    if (want === null || typeof want !== 'object') return same(value, want);
    return Object.entries(want).every(([op, arg]) => op === '$in' ? arg.some((x) => same(value, x)) : op === '$ne' ? !same(value, arg) : op === '$exists' ? has(doc, key) === arg : op === '$gt' ? value > arg : op === '$lte' ? value != null && value <= arg : (() => { throw new Error(op); })());
}
const match = (doc, query) => Object.entries(query).every(([key, want]) => key === '$and' ? want.every((q) => match(doc, q)) : key === '$or' ? want.some((q) => match(doc, q)) : field(doc, key, want));

function collection(rows = []) {
    let n = 0; const copy = (x) => JSON.parse(JSON.stringify(x));
    const put = (doc) => { const row = copy({ _id: 'id' + (++n), ...doc }); rows.push(row); return row._id; };
    const set = (query, change, many) => { const found = rows.filter((row) => match(row, query)).slice(0, many ? undefined : 1); found.forEach((row) => Object.assign(row, copy(change.$set))); return { modifiedCount: found.length }; };
    return { rows,
        find(query) { let out = rows.filter((row) => match(row, query)); const chain = { sort(by) { const [key, dir] = Object.entries(by)[0]; out = out.slice().sort((a, b) => dir * ((a[key] || 0) - (b[key] || 0))); return chain; }, limit(k) { out = out.slice(0, k); return chain; }, project() { return chain; }, async toArray() { return copy(out); } }; return chain; },
        async insertOne(doc) { return { insertedId: put(doc) }; }, async insertMany(docs) { docs.forEach((doc) => { doc._id = put(doc); }); },
        async updateOne(q, c, o) { const done = set(q, c, false); if (!done.modifiedCount && o && o.upsert) put({ ...q, ...c.$set }); return done; }, async updateMany(q, c) { return set(q, c, true); },
        async deleteOne(q) { const i = rows.findIndex((row) => match(row, q)); if (i >= 0) rows.splice(i, 1); }, async deleteMany(q) { for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], q)) rows.splice(i, 1); } };
}

// Loads db.js on top of the in-memory collection.
function database(rows) {
    const Module = require('node:module'), load = Module._load, file = collection(rows);
    Module._load = function (name, ...rest) { return /nemongo\.js$/.test(name) ? function () { return file; } : name === '@seald-io/nedb' ? function () { return { setAutocompactionInterval() {}, ensureIndex() {} }; } : load.call(this, name, ...rest); };
    try { return require('../db').CreateDB({ args: {}, parentpath: '.', getConfigFilePath: (name) => name }); } finally { Module._load = load; }
}

async function mesh({ rows = [], startup = true } = {}) {
    const { scripttask } = require('../scripttask'), events = [], mails = [], sent = {}, admin = { _id: 'user//admin', name: 'admin', domain: '' }, helper = { _id: 'user//helper', name: 'helper', domain: '' };
    const nodes = [['a', 'g1', 4, ['Pilot']], ['b', 'g1', 4, []], ['c', 'g2', 4, ['Pilot']], ['mac', 'g2', 16, ['Pilot']]].map(([id, meshid, agent, tags]) => ({ _id: id, name: 'PC-' + id.toUpperCase(), meshid, mtype: 2, agent: { id: agent }, tags }));
    const rights = { 'user//admin': () => 0xFFFFFFFF, 'user//helper': (id) => id === 'a' ? 0x20000 : id === 'b' ? 8 : null }, allowed = { 'user//admin': ['view', 'run', 'edit', 'variables'], 'user//helper': ['view', 'run'] };
    const wsagents = {}, connect = (id) => { sent[id] = sent[id] || []; wsagents[id] = { dbMeshKey: nodes.find((n) => n._id === id).meshid, dbNodeKey: id, send: (t) => sent[id].push(JSON.parse(t)) }; };
    ['a', 'b'].forEach(connect);
    const server = { config: { domains: { '': { mailserver: { config: { smtp: {} }, sendMail: (to, subject, text) => mails.push({ to, subject, text }) } } } }, db: { GetAllTypeNoTypeField: (type, domain, done) => done(null, nodes) }, DispatchEvent: (to, from, event) => events.push({ to, ...event }),
        webserver: { wsagents, meshes: { g1: { name: 'Laptops' }, g2: { name: 'Servers' } }, users: { 'user//admin': admin, 'user//helper': helper }, GetNodeWithRights(domain, user, id, done) { const node = nodes.find((n) => n._id === id), r = node && rights[user._id](id); done(node || null, r || 0, r != null); } } };
    const plugin = scripttask({ parent: server, getAccessPermissions: async (name, user) => (permission) => allowed[user._id].includes(permission) });
    plugin.db = database(rows); await plugin.db.ready; plugin.started = startup ? plugin.db.updateDBVersion(2) : Promise.resolve();
    const ask = async (action, data = {}, user = admin) => { const req = 'r' + events.length; await plugin.serveraction({ ...data, pluginaction: action, req }, { user }); const reply = events.find((event) => event.req === req); if (!reply.ok) throw new Error(reply.data); await new Promise((r) => setTimeout(r, 5)); return reply.data; };
    const agent = async (id, message) => { plugin.serveraction(message, wsagents[id]); await new Promise((r) => setTimeout(r, 8)); };
    const finish = async (id, result = {}) => { const job = sent[id].filter((m) => m.pluginaction === 'triggerJob').at(-1); await agent(id, { pluginaction: 'jobComplete', jobId: job.jobId, scriptId: job.scriptId, retVal: 'done', errVal: null, exitCode: 0, ...result }); };
    const script = (extra) => ask('saveScript', { name: 'Clean', type: 'ps1', code: '"hi"', ...extra });
    return { plugin, ask, agent, finish, script, admin, helper, nodes, wsagents, connect, sent, mails, events, rows: plugin.db.scriptFile.rows, rights, allowed, users: server.webserver.users };
}
module.exports = { mesh, database };

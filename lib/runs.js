'use strict';

// Runs, schedules, scripts and settings: everything the ScriptTask page asks the server for.
const timing = require('./timing');

const WINDOWS = [1, 2, 3, 4, 21, 22, 34, 42, 43], TYPES = ['ps1', 'bat', 'bash'], KINDS = ['Text', 'Number', 'List', 'Password'], MAILS = ['never', 'failed', 'always'];
const FAILED = ['failed', 'timeout', 'interrupted'], MAX_SCRIPT = 2097152, VERSIONS = 50;
const DEFAULTS = { timeLimit: 3600, wait: 7, keep: 90, mail: 'never', mailTo: '' };
const seconds = () => Math.floor(Date.now() / 1000);
const text = (value, length) => String(value == null ? '' : value).trim().slice(0, length);
const count = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
const fail = (message) => { const error = new Error(message); error.shown = true; throw error; };
const whole = (value, low, high, other) => { const n = Math.floor(Number(value)); return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : other; };
const names = (content) => [...new Set([...String(content).matchAll(/#([A-Z][A-Z0-9_]*)(?=#)/g)].map((m) => m[1]))];
const folderOf = (script) => String(script.path || 'Shared').replace(/^Shared\/?/, '');
const escape = (value) => String(value).replace(/[&<>"]/g, (c) => '&#' + c.charCodeAt(0) + ';');

function fits(node, script) {
    if (!node || node.mtype !== 2 || !node.agent) return false;
    const windows = WINDOWS.includes(node.agent.id);
    return script.filetype === 'bash' ? !windows : windows || (script.filetype === 'ps1' && script.unix === true);
}

module.exports = function (plugin, server) {
    const api = {}, seen = new Map();
    const db = () => plugin.db, web = () => server.webserver;
    const changed = () => plugin.updateFrontEnd();

    // ---------- Rights ----------
    const nodeRights = (user, id) => new Promise((resolve) => web().GetNodeWithRights(server.config.domains[plugin.getDomainId(user)], user, id, (node, rights, visible) => resolve(node && visible === true ? { node, rights } : null)));
    const mayRun = (found) => found.rights === 0xFFFFFFFF || ((found.rights & 0x20000) !== 0 && (found.rights & 0x200) === 0);
    // Which of these devices the user can see. Kept for a few seconds, because the page asks often.
    async function visible(user, ids) {
        let cache = seen.get(user._id);
        if (!cache || Date.now() - cache.time > 15000) { cache = { time: Date.now(), nodes: new Map() }; seen.set(user._id, cache); if (seen.size > 200) seen.delete(seen.keys().next().value); }
        await Promise.all([...new Set(ids)].filter((id) => !cache.nodes.has(id)).map(async (id) => { const found = await nodeRights(user, id); cache.nodes.set(id, found ? found.node.name || id : null); }));
        return cache.nodes;
    }
    const allNodes = (domain) => new Promise((resolve) => server.db.GetAllTypeNoTypeField('node', domain, (error, docs) => resolve(docs || [])));
    async function resolveTargets(domain, script, mode, picks) {
        if (mode === 'devices') return picks;
        return (await allNodes(domain)).filter((node) => { node.mtype = node.mtype || 2; return fits(node, script) && (mode === 'groups' ? picks.includes(node.meshid) : (node.tags || []).some((tag) => picks.includes(tag))); }).map((node) => node._id);
    }
    async function permitted(user, ids) {
        const found = await Promise.all(ids.map(async (id) => { const f = await nodeRights(user, id); return f && mayRun(f) ? id : null; }));
        return found.filter(Boolean);
    }
    function targetText(domain, mode, picks) {
        if (mode === 'groups') return 'Device group: ' + picks.map((id) => (web().meshes[id] || {}).name || 'Deleted group').join(', ');
        if (mode === 'tags') return 'Tag: ' + picks.join(', ');
        return null;
    }
    const online = (id) => web().wsagents[id] != null;

    // ---------- Input ----------
    async function readScript(id, domain) { return await db().one(id, 'script', domain) || fail('Script not found.'); }
    async function askedValues(script, domain) {
        const variables = await db().all('variable', domain), filled = new Set(variables.filter((v) => v.scope !== 'script' || String(v.scopeTarget) === String(script._id)).map((v) => v.name));
        const set = script.values || {};
        return names(script.content).filter((name) => set[name] || !filled.has(name)).map((name) => Object.assign({ name, label: name, kind: 'Text', def: '', list: '' }, set[name]));
    }
    async function readValues(given, script, domain, old) {
        const vals = {}; given = given && typeof given === 'object' ? given : {};
        for (const ask of await askedValues(script, domain)) {
            let value = Object.prototype.hasOwnProperty.call(given, ask.name) ? given[ask.name] : null;
            if (value == null && ask.kind === 'Password' && old) value = old[ask.name];
            value = value == null ? '' : String(value).slice(0, 4000);
            if (!value.trim()) fail('Enter a value for "' + ask.label + '".');
            if (ask.kind === 'Number' && !/^-?\d+(\.\d+)?$/.test(value)) fail('"' + ask.label + '" must be a number.');
            if (ask.kind === 'List' && !ask.list.split(',').map((x) => x.trim()).includes(value)) fail('Choose a value from the list for "' + ask.label + '".');
            vals[ask.name] = value;
        }
        return vals;
    }
    async function secretNames(script, domain) { return (await askedValues(script, domain)).filter((ask) => ask.kind === 'Password').map((ask) => ask.name); }
    function readOptions(command, settings) {
        return { timeLimit: whole(command.timeLimit, 60, 86400, settings.timeLimit), wait: whole(command.wait, 0, 365, settings.wait), mail: MAILS.includes(command.mail) ? command.mail : 'never', save: command.save === 'failed' ? 'failed' : 'all' };
    }
    function readTargets(command) {
        const mode = ['devices', 'groups', 'tags'].includes(command.mode) ? command.mode : 'devices';
        const picks = [...new Set((Array.isArray(command.picks) ? command.picks : []).filter((id) => typeof id === 'string' && id))].slice(0, 10000);
        if (!picks.length) fail('Select at least one device.');
        return { mode, picks };
    }
    const settingsFor = async (domain) => { const saved = await db().getSettings(domain), out = {}; for (const key of Object.keys(DEFAULTS)) out[key] = saved[key] == null ? DEFAULTS[key] : saved[key]; return out; };

    // ---------- Runs ----------
    // Creates a run and its jobs. Devices that are offline wait or are skipped.
    async function createRun(o) {
        const now = seconds(), started = o.nodes.filter((id) => online(id) || o.wait > 0), skipped = o.nodes.filter((id) => !started.includes(id));
        const runId = String(await db().add({ type: 'run', domain: o.domain, scriptId: String(o.script._id), scriptName: o.script.name, by: o.by, scheduleId: o.scheduleId || null, scheduleName: o.scheduleName || null,
            target: o.target || null, at: now, timeLimit: o.timeLimit, wait: o.wait, mail: o.mail, save: o.save || 'all', vals: o.vals, secrets: o.secrets || [], finishedAt: null }));
        await db().update(o.script._id, { lastRun: now });
        if (skipped.length) await db().setRunList(runId, 'skipped', skipped);
        await db().addJobs(started.map((node) => newJob(o, runId, node, now)));
        await settle(runId);
        return runId;
    }
    function newJob(o, runId, node, now) {
        return { runId, node, domain: o.domain, scriptId: o.script._id, scriptName: o.script.name, runBy: o.by, scheduleId: o.scheduleId || null, queueTime: now, dontQueueUntil: now, timeLimit: o.timeLimit,
            expiresAt: online(node) ? now + Math.max(1, o.wait) * 86400 : now + o.wait * 86400 };
    }
    // Ends a run after its last device: passwords are removed and the email is sent.
    async function settle(runId) {
        if (!runId || !await db().finishRun(runId, seconds())) return;
        const run = (await db().get(runId))[0];
        if ((run.secrets || []).length) { const vals = { ...run.vals }; run.secrets.forEach((name) => { delete vals[name]; }); await db().update(run._id, { vals, secretsRemoved: true }); }
        try { await mailRun(run); } catch (error) { console.log('PLUGIN: ScriptTask: Could not send the email.', error); }
        // With "Only failures", the run keeps the names of the successful devices but not their results.
        if (run.save === 'failed') {
            const good = (await db().getRunJobs(runId)).filter((job) => job.status === 'ok');
            if (good.length) { await db().setRunList(runId, 'succeeded', [...new Set([...(run.succeeded || []), ...good.map((job) => job.node)])]); await db().removeJobs(good.map((job) => job._id)); }
        }
    }
    // Devices that are only listed on the run, in the form of a job.
    const listed = (run) => [...(run.skipped || []).map((node) => ({ _id: '', node, status: 'skipped', errorVal: 'The device was offline.' })), ...(run.succeeded || []).map((node) => ({ _id: '', node, status: 'ok', returnVal: 'Succeeded. The output was not saved.' }))];
    api.settle = settle;

    async function mailRun(run) {
        if (run.mail === 'never' || !run.mail) return;
        const settings = await settingsFor(run.domain), jobs = (await db().getRunJobs(run._id)).concat(listed(run)), bad = jobs.filter((job) => FAILED.includes(job.status));
        if (!settings.mailTo || (run.mail === 'failed' && !bad.length)) return;
        const named = new Map((await allNodes(run.domain)).map((node) => [node._id, node.name])), label = { failed: 'Failed', timeout: 'Timed out', interrupted: 'Interrupted' };
        const n = (status) => jobs.filter((job) => job.status === status).length;
        const lines = [['Script', run.scriptName], ['Started', new Date(run.at * 1000).toLocaleString() + ' by ' + run.by + (run.scheduleName ? ' (' + run.scheduleName + ')' : '')], ['Succeeded', n('ok')], ['Failed', bad.length], ['Skipped or canceled', n('skipped') + n('canceled')]];
        const list = bad.slice(0, 50).map((job) => (named.get(job.node) || 'Deleted device') + ': ' + label[job.status] + (job.exitCode ? ', exit code ' + job.exitCode : ''));
        if (bad.length > 50) list.push('and ' + (bad.length - 50) + ' more');
        const subject = 'ScriptTask: ' + run.scriptName + ' ' + (bad.length ? 'failed on ' + count(bad.length, 'device') : 'finished on ' + count(jobs.length, 'device'));
        send(run.domain, settings.mailTo, subject, lines.map((l) => l.join(': ')).concat(list.length ? ['', 'Failed devices:'].concat(list) : [], '', 'Open ScriptTask in MeshCentral to see the output.').join('\n'),
            '<p>' + lines.map((l) => '<b>' + escape(l[0]) + ':</b> ' + escape(l[1])).join('<br>') + '</p>' + (list.length ? '<p><b>Failed devices</b><br>' + list.map(escape).join('<br>') + '</p>' : '') + '<p>Open ScriptTask in MeshCentral to see the output.</p>');
    }
    // MeshCentral's own mail server, as set up in its config.json.
    function mailServer(domain) {
        const mail = (server.config.domains[domain] || {}).mailserver || server.mailserver;
        return mail && typeof mail.sendMail === 'function' ? mail : null;
    }
    function send(domain, to, subject, body, html) {
        const mail = mailServer(domain); if (!mail) return false;
        const config = mail.config || {};
        // MeshCentral's sendMail ignores "sendmail" servers, so those get the message directly.
        if (!config.smtp && !config.sendgrid && config.sendmail && Array.isArray(mail.pendingMails)) mail.pendingMails.push({ to, from: config.sendmail.from, subject, text: body, html });
        mail.sendMail(to, subject.replace(/[\r\n]+/g, ' '), body, html);
        return true;
    }

    // ---------- Work that runs every minute ----------
    api.tick = async function () {
        const now = seconds(), touched = new Set();
        for (const job of await db().getLateJobs(now)) {
            await db().closeJob(job._id, job.dispatchTime ? { completeTime: now, status: 'interrupted', jobState: 'interrupted', errorVal: 'The device did not report a result.' }
                : { completeTime: now, status: 'skipped', jobState: 'expired', errorVal: 'The device did not come online in time.' });
            touched.add(job.runId);
        }
        if (Date.now() - lastGone > 600000) await closeDeleted(now, touched);
        for (const runId of touched) await settle(runId);
        for (const schedule of await db().getDueSchedules(now)) {
            // The next time is saved first, so a problem never repeats a run.
            await db().update(schedule._id, { nextRun: timing.next(schedule, now), problem: null });
            try { await runSchedule(schedule, null); } catch (error) {
                await db().update(schedule._id, { problem: error.shown ? error.message : 'The schedule could not start.' });
                if (!error.shown) console.log('PLUGIN: ScriptTask: Could not start a schedule.', error);
            }
            touched.add(schedule._id);
        }
        if (touched.size) changed();
    };
    async function finishDeleted() { const touched = new Set(); await closeDeleted(seconds(), touched); for (const runId of touched) await settle(runId); }
    const idsOf = (command) => [...new Set((Array.isArray(command.ids) ? command.ids : []).filter((id) => typeof id === 'string' && id))].slice(0, 1000);
    // Devices that were deleted from MeshCentral can never answer.
    let lastGone = 0;
    async function closeDeleted(now, touched) {
        lastGone = Date.now();
        const jobs = await db().getOpenJobs({});
        for (const domain of new Set(jobs.map((job) => job.domain || ''))) {
            const known = new Set((await allNodes(domain)).map((node) => node._id));
            if (!known.size) continue; // The device list could not be read.
            for (const job of jobs) if ((job.domain || '') === domain && !known.has(job.node)) {
                await db().closeJob(job._id, { completeTime: now, status: 'skipped', jobState: 'deleted', errorVal: 'The device was deleted from MeshCentral.' }); touched.add(job.runId);
            }
        }
    }
    function owner(schedule) {
        const users = web().users;
        if (schedule.byId) return users[schedule.byId] || null;
        return Object.values(users).find((user) => user.name === schedule.by && plugin.getDomainId(user) === schedule.domain) || null;
    }
    async function runSchedule(schedule, user) {
        const script = await readScript(schedule.scriptId, schedule.domain), as = user || owner(schedule);
        if (!as) fail('The user account of this schedule no longer exists. Edit and save the schedule to take it over.');
        if (!await plugin.hasPermission(as, 'run')) fail(as.name + ' is not allowed to run scripts.');
        const all = await resolveTargets(schedule.domain, script, schedule.mode, schedule.picks), busy = new Set((await db().getOpenJobs({ scheduleId: String(schedule._id) })).map((job) => job.node));
        const nodes = (await permitted(as, all)).filter((id) => !busy.has(id));
        if (!nodes.length) { if (busy.size) return null; fail('No device was available.'); }
        const runId = await createRun({ script, nodes, domain: schedule.domain, vals: schedule.vals || {}, secrets: await secretNames(script, schedule.domain), by: user ? user.name : schedule.by, scheduleId: String(schedule._id), scheduleName: schedule.name,
            target: targetText(schedule.domain, schedule.mode, schedule.picks), timeLimit: schedule.timeLimit, wait: schedule.wait, mail: schedule.mail, save: schedule.save });
        await db().update(schedule._id, { lastRunId: runId, problem: null });
        return runId;
    }
    // Devices of a schedule that did not start yet: offline ones, also when the job was
    // already sent and the device never confirmed that it started.
    async function cancelWaiting(schedule, user, reason) {
        const jobs = (await db().getOpenJobs({ scheduleId: String(schedule._id) })).filter((job) => job.dispatchTime == null || (job.startTime == null && !online(job.node))); let n = 0;
        for (const job of jobs) if ((await db().closeJob(job._id, { completeTime: seconds(), jobState: 'canceled', status: 'canceled', canceledBy: user.name, cancelReason: reason })).modifiedCount) n++;
        for (const runId of new Set(jobs.map((job) => job.runId))) await settle(runId);
        return n ? ' ' + count(n, 'waiting device') + ' canceled.' : '';
    }
    api.clean = async function () {
        for (const domain of Object.keys(server.config.domains)) await db().deleteRuns({ finishedAt: { $gt: 0, $lte: seconds() - (await settingsFor(domain)).keep * 86400 } }, domain);
    };

    // ---------- What the page shows ----------
    const jobView = (job, map) => ({ id: String(job._id), node: job.node, name: map.get(job.node), status: job.status || (job.dispatchTime ? 'running' : 'waiting'), code: job.exitCode, start: job.startTime || job.dispatchTime, end: job.status === 'skipped' ? null : job.completeTime,
        first: text(job.cancelReason ? job.cancelReason + ' by ' + job.canceledBy : job.errorVal || job.returnVal, 4000).split('\n')[0].slice(0, 200) });
    const runView = (run) => ({ id: String(run._id), script: run.scriptId, name: run.scriptName, at: run.at, by: run.by, sched: run.scheduleName, target: run.target, limit: run.timeLimit, wait: run.wait, mail: run.mail, save: run.save || 'all', done: run.finishedAt });
    async function runList(user, domain) {
        const runs = await db().getRuns(domain, 500), states = await db().getRunStates(runs.map((run) => String(run._id))), map = await visible(user, states.map((job) => job.node)), by = new Map();
        for (const job of states) {
            if (!map.get(job.node)) continue;
            if (!by.has(job.runId)) by.set(job.runId, { ok: 0, no: 0, go: 0, wa: 0, other: 0 });
            by.get(job.runId)[job.status === 'ok' ? 'ok' : FAILED.includes(job.status) ? 'no' : job.status ? 'other' : job.dispatchTime ? 'go' : 'wa']++;
        }
        return runs.filter((run) => by.has(String(run._id))).map((run) => Object.assign(runView(run), { c: by.get(String(run._id)) }));
    }
    async function scheduleList(user, domain, scripts) {
        const out = []; let nodes = null, known = null;
        for (const s of await db().all('schedule', domain)) {
            const script = scripts.find((x) => String(x._id) === s.scriptId); if (!script) continue;
            if (!nodes) { nodes = await allNodes(domain); known = new Set(nodes.map((node) => node._id)); }
            // Devices that were deleted from MeshCentral do not count.
            const ids = s.mode === 'devices' ? s.picks.filter((id) => known.has(id)) : nodes.filter((node) => { node.mtype = node.mtype || 2; return fits(node, script) && (s.mode === 'groups' ? s.picks.includes(node.meshid) : (node.tags || []).some((tag) => s.picks.includes(tag))); }).map((node) => node._id);
            const map = await visible(user, ids), shown = ids.filter((id) => map.get(id)), person = owner(s);
            // Without any device left, a full administrator can still remove the schedule.
            const mine = (person != null && person._id === user._id) || (!ids.length && user.siteadmin === 0xFFFFFFFF);
            if (!mine && !shown.length) continue;
            const secrets = (await askedValues(script, domain)).filter((ask) => ask.kind === 'Password').map((ask) => ask.name), vals = { ...s.vals }; secrets.forEach((name) => { delete vals[name]; });
            out.push({ id: String(s._id), name: s.name, script: s.scriptId, mode: s.mode, picks: s.mode === 'devices' ? s.picks.filter((id) => map.get(id)) : s.picks, target: targetText(domain, s.mode, s.picks) || (shown.length === 1 ? map.get(shown[0]) : 'Selected devices'), count: shown.length,
                recur: s.recur, interval: s.interval, startAt: s.startAt, endAt: s.endAt, days: s.daysOfWeek, wait: s.wait, limit: s.timeLimit, mail: s.mail, save: s.save || 'all', paused: s.paused === true, next: s.nextRun, last: s.lastRunId, by: s.by, problem: s.problem, vals, manage: mine || shown.length === ids.length });
        }
        return out.sort((a, b) => a.name.localeCompare(b.name));
    }
    async function managed(command, user, domain) {
        const list = await scheduleList(user, domain, await db().all('script', domain)), row = list.find((s) => s.id === String(command.id));
        if (!row) fail('Schedule not found.');
        if (!row.manage) fail('You need access to all devices of this schedule.');
        return db().one(command.id, 'schedule', domain);
    }
    async function visibleRun(id, user, domain) {
        const run = await db().one(id, 'run', domain) || fail('Run not found.'), all = (await db().getRunJobs(id)).concat(listed(run)), map = await visible(user, all.map((job) => job.node)), jobs = all.filter((job) => map.get(job.node));
        if (!jobs.length) fail('Run not found.');
        return { run, jobs, map };
    }
    async function freeName(name, id, domain) {
        name = text(name, 160); if (!name || /[\r\n\\/]/.test(name)) fail('Enter a name without slashes.');
        if ((await db().all('script', domain, { name: 1 })).some((s) => String(s._id) !== String(id) && String(s.name).toLowerCase() === name.toLowerCase())) fail('Another script has this name.');
        return name;
    }

    // ---------- Requests: [permission, work] ----------
    api.requests = {
        load: ['view', async (command, user, domain) => {
            const [scripts, may, settings, variables] = await Promise.all([db().all('script', domain), Promise.all(['run', 'edit', 'variables'].map((name) => plugin.hasPermission(user, name))), settingsFor(domain), db().all('variable', domain)]);
            const rows = await Promise.all(scripts.map(async (s) => ({ id: String(s._id), name: s.name, folder: folderOf(s), type: s.filetype, desc: s.desc || '', unix: s.unix === true, limit: s.timeLimit || null, restarts: s.restarts === true, last: s.lastRun, ask: await askedValues(s, domain) })));
            const [runs, schedules] = await Promise.all([runList(user, domain), scheduleList(user, domain, scripts)]);
            const mailTo = settings.mailTo; if (!may[2]) delete settings.mailTo;
            return { may: { run: may[0], edit: may[1], variables: may[2] }, scripts: rows, runs, schedules, settings: Object.assign(settings, { mailReady: mailServer(domain) != null, mailSet: Boolean(mailTo) }),
                // Names are needed in the script editor; values are only for people who manage them.
                variables: variables.map((v) => ({ id: String(v._id), name: v.name, scope: v.scope, target: v.scopeTarget == null ? null : String(v.scopeTarget), value: may[2] ? v.value : undefined })) };
        }],
        run: ['view', async (command, user, domain) => {
            const { run, jobs, map } = await visibleRun(command.id, user, domain), vals = { ...run.vals }; (run.secrets || []).forEach((name) => { delete vals[name]; });
            return { run: Object.assign(runView(run), { vals }), jobs: jobs.map((job) => jobView(job, map)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) };
        }],
        output: ['view', async (command, user, domain) => {
            const job = await db().one(command.id, 'job', domain), map = job && await visible(user, [job.node]);
            if (!job || !map.get(job.node)) fail('Result not found.');
            return Object.assign(jobView(job, map), { script: job.scriptName, out: job.returnVal, err: job.errorVal, canceled: job.cancelReason ? job.cancelReason + ' by ' + job.canceledBy : null });
        }],
        device: ['view', async (command, user, domain) => {
            const map = await visible(user, [String(command.node)]);
            if (!map.get(command.node)) fail('Device not found.');
            return { jobs: (await db().getNodeJobs(command.node, domain)).filter((job) => !job.replaced).map((job) => Object.assign(jobView(job, map), { script: job.scriptName, by: job.runBy, at: job.dispatchTime || job.queueTime })) };
        }],
        script: ['view', async (command, user, domain) => {
            const s = await readScript(command.id, domain);
            return { id: String(s._id), name: s.name, folder: folderOf(s), type: s.filetype, desc: s.desc || '', code: s.content, limit: s.timeLimit || null, unix: s.unix === true, restarts: s.restarts === true, values: s.values || {}, versions: (await db().getVersions(s._id, domain)).map((v) => ({ id: String(v._id), n: v.n, at: v.at, by: v.by, note: v.note })) };
        }],
        version: ['view', async (command, user, domain) => { const v = await db().one(command.id, 'scriptVersion', domain) || fail('Version not found.'); return { n: v.n, code: v.content }; }],

        start: ['run', async (command, user, domain) => {
            const script = await readScript(command.script, domain), settings = await settingsFor(domain), { mode, picks } = readTargets(command), vals = await readValues(command.vals, script, domain);
            const ids = await resolveTargets(domain, script, mode, picks), nodes = await permitted(user, ids);
            if (!nodes.length) fail('None of the selected devices allows you to run scripts.');
            const runId = await createRun(Object.assign(readOptions(command, settings), { script, nodes, domain, vals, secrets: await secretNames(script, domain), by: user.name, target: targetText(domain, mode, picks) }));
            plugin.dispatchSoon();
            return { id: runId, message: 'Started on ' + count(nodes.length, 'device') + '.' + (mode === 'devices' && ids.length > nodes.length ? ' ' + count(ids.length - nodes.length, 'device') + ' skipped: you are not allowed to run scripts there.' : '') };
        }],
        cancelRun: ['run', async (command, user, domain) => {
            const { jobs } = await visibleRun(command.id, user, domain); let n = 0;
            for (const job of jobs.filter((x) => x.completeTime == null)) {
                const update = await db().closeJob(job._id, { completeTime: seconds(), jobState: 'canceled', status: 'canceled', canceledBy: user.name, cancelReason: job.dispatchTime ? 'Stopped' : 'Canceled before it started' });
                if (update.modifiedCount) { n++; if (job.dispatchTime) plugin.tellAgent(web().wsagents[job.node], 'stopJob', job._id); }
            }
            await settle(command.id); return { message: 'Canceled on ' + count(n, 'device') + '.' };
        }],
        retryRun: ['run', async (command, user, domain) => {
            const { run, jobs } = await visibleRun(command.id, user, domain), script = await readScript(run.scriptId, domain), failed = jobs.filter((job) => FAILED.includes(job.status)), allowed = new Set(await permitted(user, failed.map((job) => job.node)));
            if (run.secretsRemoved) fail('This script needs a password, and it is not kept after a run. Select Run again and enter it.');
            const again = failed.filter((job) => allowed.has(job.node)); if (!again.length) fail('There are no failed devices to run again.');
            await db().update(run._id, { finishedAt: null });
            const base = { script, domain, by: user.name, scheduleId: run.scheduleId, timeLimit: run.timeLimit, wait: Math.max(1, run.wait) };
            await db().addJobs(again.map((job) => newJob(base, String(run._id), job.node, seconds())));
            for (const job of again) await db().update(job._id, { replaced: true });
            plugin.dispatchSoon(); return { message: 'Running again on ' + count(again.length, 'device') + '.' };
        }],

        saveSchedule: ['run', async (command, user, domain) => {
            const old = command.id ? await managed(command, user, domain) : null, script = await readScript(command.script, domain), settings = await settingsFor(domain), { mode, picks } = readTargets(command);
            const record = Object.assign(readOptions(command, settings), { name: text(command.name, 160) || script.name, scriptId: String(script._id), mode, picks, vals: await readValues(command.vals, script, domain, old && old.vals),
                recur: ['once', 'minutes', 'hourly', 'daily', 'weekly'].includes(command.recur) ? command.recur : 'once', interval: whole(command.interval, 1, 999, 1), startAt: whole(command.startAt, 1, 8640000000000, 0), endAt: command.endAt ? whole(command.endAt, 1, 8640000000000, null) : null,
                daysOfWeek: [...new Set((Array.isArray(command.days) ? command.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))], zone: text(command.zone, 60), by: user.name, byId: user._id, problem: null });
            if (record.recur === 'weekly' && !record.daysOfWeek.length) fail('Select at least one weekday.');
            record.nextRun = timing.next(record, seconds());
            if (record.nextRun == null) fail('Choose a time in the future.');
            const ids = await resolveTargets(domain, script, mode, picks), allowed = await permitted(user, ids);
            if (ids.length && !allowed.length) fail('None of the selected devices allows you to run scripts.');
            if (mode === 'devices') record.picks = allowed;
            if (old) await db().update(old._id, record); else await db().add(Object.assign({ type: 'schedule', domain, paused: false, lastRunId: null }, record));
            const canceled = old && record.wait === 0 ? await cancelWaiting(old, user, 'Schedule changed to skip offline devices') : '';
            return { message: (old ? 'Schedule saved.' : 'Schedule created.') + canceled };
        }],
        pauseSchedule: ['run', async (command, user, domain) => {
            const s = await managed(command, user, domain), paused = command.paused === true;
            if (!paused && timing.next(s, seconds()) == null) fail('This schedule has ended. Edit it to set a new time.');
            await db().update(s._id, { paused, nextRun: paused ? s.nextRun : timing.next(s, seconds()) }); return { message: paused ? 'Schedule paused.' : 'Schedule resumed.' };
        }],
        deleteSchedule: ['run', async (command, user, domain) => { const s = await managed(command, user, domain); await db().delete(s._id); return { message: 'Schedule deleted.' + await cancelWaiting(s, user, 'Schedule deleted') }; }],
        runSchedule: ['run', async (command, user, domain) => {
            const s = await managed(command, user, domain), id = await runSchedule(s, user);
            if (!id) fail('The previous run is still open on all devices.');
            plugin.dispatchSoon(); return { id, message: 'Started.' };
        }],

        saveScript: ['edit', async (command, user, domain) => {
            const old = command.id ? await readScript(command.id, domain) : null, name = await freeName(command.name, command.id, domain); let content = String(command.code == null ? '' : command.code);
            if (!TYPES.includes(command.type)) fail('Choose PowerShell, Batch or Bash.');
            if (!content.trim()) fail('The script is empty.');
            if (content.length > MAX_SCRIPT) fail('The script is larger than 2 MB.');
            content = content.replace(/\r\n?/g, '\n'); if (command.type !== 'bash') content = content.replace(/\n/g, '\r\n');
            const folder = text(command.folder, 160).split(/[\\/]+/).map((part) => part.trim()).filter(Boolean).join('/'), values = {}, given = command.values && typeof command.values === 'object' ? command.values : {};
            for (const key of names(content)) if (Object.prototype.hasOwnProperty.call(given, key) && given[key]) { const v = given[key], kind = KINDS.includes(v.kind) ? v.kind : 'Text'; values[key] = { label: text(v.label, 160) || key, kind, def: kind === 'Password' ? '' : text(v.def, 4000), list: kind === 'List' ? text(v.list, 4000) : '' }; }
            const record = { name, path: folder ? 'Shared/' + folder : 'Shared', desc: text(command.desc, 500), filetype: command.type, content, contentHash: db().hash(content), timeLimit: command.limit ? whole(command.limit, 60, 86400, null) : null, unix: command.type === 'ps1' && command.unix === true, restarts: command.restarts === true, values };
            let id = old && old._id;
            if (old) { await db().update(id, record); if (old.name !== name) await db().renameScript(old, name); } else id = await db().add(Object.assign({ type: 'script', domain, lastRun: null }, record));
            const saved = await db().getVersions(id, domain), version = (n, code, by, note, at) => db().add({ type: 'scriptVersion', domain, scriptId: String(id), n, at, by, note, content: code });
            // Only a change of the code makes a version. Other details are just saved.
            const newCode = !old || old.content.replace(/\r\n?/g, '\n') !== content.replace(/\r\n/g, '\n');
            if (newCode && old && !saved.length) await version(1, old.content, '', 'Original', null);
            if (newCode) await version(saved.length ? saved[0].n + 1 : old ? 2 : 1, content, user.name, text(command.note, 160) || (old ? 'Changed' : 'Created'), seconds());
            for (const extra of saved.slice(VERSIONS - 1)) await db().delete(extra._id);
            return { id: String(id), message: 'Saved.' };
        }],
        deleteScripts: ['edit', async (command, user, domain) => {
            const kept = []; let n = 0;
            for (const id of idsOf(command)) {
                const s = await db().one(id, 'script', domain); if (!s) continue;
                if ((await db().getOpenJobs({ scriptId: s._id })).length) kept.push(s.name); else { await db().deleteScript(s, domain); n++; }
            }
            const why = kept.length ? 'Still running or waiting for devices: ' + kept.slice(0, 5).join(', ') + (kept.length > 5 ? ' and ' + (kept.length - 5) + ' more' : '') + '. Cancel the run first.' : '';
            if (!n) fail(why || 'Script not found.');
            return { message: count(n, 'script') + ' deleted.' + (why ? ' ' + why : '') };
        }],

        saveVariable: ['variables', async (command, user, domain) => {
            const name = text(command.name, 160), scope = ['global', 'script', 'mesh', 'node'].includes(command.scope) ? command.scope : 'global', target = scope === 'global' ? null : String(command.target || '');
            if (!/^[A-Za-z_][A-Za-z0-9_:.\-]*$/.test(name)) fail('Use letters, numbers and _ for the name. Start with a letter.');
            if (scope !== 'global' && !target) fail('Choose what the variable applies to.');
            if ((await db().all('variable', domain)).some((v) => String(v._id) !== String(command.id) && v.name === name && v.scope === scope && String(v.scopeTarget || '') === String(target || ''))) fail('This variable already exists there.');
            const record = { name, scope, scopeTarget: target, value: String(command.value == null ? '' : command.value).slice(0, 4000) };
            if (command.id) { const old = await db().one(command.id, 'variable', domain) || fail('Variable not found.'); await db().update(old._id, record); } else await db().add(Object.assign({ type: 'variable', domain }, record));
            return { message: 'Variable saved.' };
        }],
        deleteVariable: ['variables', async (command, user, domain) => { const v = await db().one(command.id, 'variable', domain) || fail('Variable not found.'); await db().delete(v._id); return { message: 'Variable deleted.' }; }],
        saveSettings: ['variables', async (command, user, domain) => {
            const to = text(command.mailTo, 1000).split(/[,;\s]+/).filter(Boolean), bad = to.find((address) => !/^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(address));
            if (bad) fail('"' + bad + '" is not an email address.');
            if (command.mail !== 'never' && !to.length) fail('Enter an email address.');
            await db().saveSettings(domain, { timeLimit: whole(command.timeLimit, 60, 86400, DEFAULTS.timeLimit), wait: whole(command.wait, 0, 365, DEFAULTS.wait), keep: whole(command.keep, 7, 3650, DEFAULTS.keep), mail: MAILS.includes(command.mail) ? command.mail : 'never', mailTo: to.join(', ') });
            return { message: 'Settings saved.' };
        }],
        clearActivity: ['variables', async (command, user, domain) => {
            await finishDeleted(); const n = await db().deleteRuns({}, domain), open = (await db().getRuns(domain, 500)).length;
            return { message: (n ? count(n, 'finished run') + ' deleted.' : 'There are no finished runs.') + (open ? ' ' + count(open, 'run') + ' kept: devices are still waiting or running.' : '') };
        }],
        deleteRuns: ['variables', async (command, user, domain) => {
            await finishDeleted(); const ids = idsOf(command), n = await db().deleteRuns({ _id: { $in: db().idList(ids) } }, domain); let open = 0;
            for (const id of ids) if (await db().one(id, 'run', domain)) open++;
            const why = open ? count(open, 'run') + ' kept: devices are still waiting or running. Cancel the run first.' : '';
            if (!n) fail(why || 'Run not found.');
            return { message: count(n, 'run') + ' deleted.' + (why ? ' ' + why : '') };
        }],
        testMail: ['variables', async (command, user, domain) => {
            const settings = await settingsFor(domain); if (!settings.mailTo) fail('Save an email address first.');
            if (!send(domain, settings.mailTo, 'ScriptTask test email', 'Email from ScriptTask works.', '<p>Email from ScriptTask works.</p>')) fail('Email is not set up in MeshCentral.');
            return { message: 'Test email sent to ' + settings.mailTo + '.' };
        }]
    };

    // ---------- CSV ----------
    api.csv = async function (user, domain, runId) {
        const cell = (v) => { let value = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(value)) value = "'" + value; return '"' + value.replace(/"/g, '""') + '"'; }, rows = [['Script', 'Started', 'Started by', 'Schedule', 'Device', 'Status', 'Exit code', 'Finished', 'Output', 'Error']];
        const label = { ok: 'Succeeded', failed: 'Failed', timeout: 'Timed out', interrupted: 'Interrupted', canceled: 'Canceled', skipped: 'Skipped' }, iso = (t) => t ? new Date(t * 1000).toISOString() : '';
        const runs = runId ? [(await visibleRun(runId, user, domain)).run] : await db().getRuns(domain, 200);
        for (const run of runs) {
            const full = runId ? run : await db().one(run._id, 'run', domain); if (!full) continue;
            const jobs = (await db().getRunJobs(run._id)).concat(listed(full)), map = await visible(user, jobs.map((job) => job.node));
            for (const job of jobs) if (map.get(job.node)) rows.push([run.scriptName, iso(run.at), run.by, run.scheduleName, map.get(job.node), label[job.status] || (job.dispatchTime ? 'Running' : 'Waiting'), job.exitCode, iso(job.completeTime), job.returnVal, job.cancelReason ? job.cancelReason + ' by ' + job.canceledBy : job.errorVal]);
        }
        return '\ufeff' + rows.map((row) => row.map(cell).join(',')).join('\r\n');
    };
    return api;
};

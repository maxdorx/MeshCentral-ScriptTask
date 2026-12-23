'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const timing = require('../lib/timing');
const migrate = require('../lib/migrate');
const { mesh, database } = require('./helpers');
const now = () => Math.floor(Date.now() / 1000), sec = (iso) => Date.parse(iso) / 1000;

test('a run shows output, error text and exit code for every device', async () => {
    const m = await mesh(), { id } = await m.script();
    const run = await m.ask('start', { script: id, picks: ['a', 'b', 'c'], wait: 1 });
    await m.finish('a'); await m.finish('b', { retVal: 'part', errVal: 'Access denied', exitCode: 5 });
    const { jobs } = await m.ask('run', { id: run.id });
    assert.deepEqual(jobs.map((j) => [j.name, j.status, j.code, j.first]), [['PC-A', 'ok', 0, 'done'], ['PC-B', 'failed', 5, 'Access denied'], ['PC-C', 'waiting', null, '']]);
    const full = await m.ask('output', { id: jobs[1].id }); assert.deepEqual([full.out, full.err], ['part', 'Access denied']);
    m.connect('c'); await m.plugin.queueRun(); await m.finish('c', { jobState: 'timeout', errVal: 'Stopped', exitCode: null });
    const list = (await m.ask('load')).runs; assert.deepEqual(list[0].c, { ok: 1, no: 2, go: 0, wa: 0, other: 0 }); assert.ok(list[0].done);
});

test('offline devices are skipped or expire, and silent devices are closed', async () => {
    const m = await mesh(), { id } = await m.script();
    await m.ask('start', { script: id, picks: ['c'], wait: 0 }); assert.ok(!m.rows.some((r) => r.type === 'job'), 'no record per skipped device'); assert.deepEqual((await m.ask('load')).runs[0].c, { ok: 0, no: 0, go: 0, wa: 0, other: 1 });
    await m.ask('start', { script: id, picks: ['a', 'c'], wait: 1 });
    const [sentJob, waiting] = m.rows.filter((r) => r.type === 'job'); waiting.expiresAt = now() - 1; sentJob.dispatchTime = now() - 9 * 86400;
    await m.plugin.queueRun(); assert.equal(waiting.jobState, 'expired'); assert.equal(sentJob.status, 'interrupted'); assert.ok(m.rows.filter((r) => r.type === 'run').every((r) => r.finishedAt));
});

test('cancel stops running devices; retry repeats only failed ones and keeps the old result', async () => {
    const m = await mesh(), { id } = await m.script(), run = await m.ask('start', { script: id, picks: ['a', 'b'] });
    await m.finish('a', { errVal: 'bad', exitCode: 1 }); await m.ask('cancelRun', { id: run.id });
    assert.equal(m.sent.b.at(-1).pluginaction, 'stopJob');
    await m.finish('b'); assert.equal((await m.ask('run', { id: run.id })).jobs[1].status, 'canceled');
    await m.ask('retryRun', { id: run.id }); const { jobs } = await m.ask('run', { id: run.id });
    assert.deepEqual(jobs.map((j) => j.status), ['running', 'canceled']); assert.equal(m.rows.filter((r) => r.type === 'job').length, 3);
});

test('rights: devices, permissions and secrets', async () => {
    const m = await mesh(), { id } = await m.script({ code: '#PASS#', values: { PASS: { label: 'Password', kind: 'Password' } } });
    await assert.rejects(m.ask('saveScript', { name: 'x', type: 'ps1', code: 'x' }, m.helper), /permission/);
    await assert.rejects(m.ask('saveSettings', {}, m.helper), /permission/);
    await assert.rejects(m.ask('start', { script: id, picks: ['b', 'c'], vals: { PASS: 'x' } }, m.helper), /None of the selected/);
    await assert.rejects(m.ask('start', { script: id, picks: ['a'] }), /Enter a value/);
    const run = await m.ask('start', { script: id, picks: ['a', 'b'], vals: { PASS: 'hunter2' } });
    assert.equal(m.sent.a.at(-1).replaceVars.PASS, 'hunter2');
    assert.doesNotMatch(JSON.stringify([await m.ask('load'), await m.ask('run', { id: run.id })]), /hunter2/);
    assert.deepEqual((await m.ask('run', { id: run.id }, m.helper)).jobs.map((j) => j.name), ['PC-A', 'PC-B']);
    await m.finish('a', { errVal: 'x' }); await m.finish('b'); assert.doesNotMatch(JSON.stringify(m.rows), /hunter2/);
    await assert.rejects(m.ask('retryRun', { id: run.id }), /password/);
    const hidden = await m.ask('start', { script: id, picks: ['c'], vals: { PASS: 'z' }, wait: 1 }); await assert.rejects(m.ask('run', { id: hidden.id }, m.helper), /not found/);
    await m.ask('saveVariable', { name: 'SITE', scope: 'global', value: 'secret-site' }); assert.doesNotMatch(JSON.stringify(await m.ask('load', {}, m.helper)), /secret-site/);
});

test('the most specific variable applies, and a value for the run wins', async () => {
    const m = await mesh(); await m.ask('saveVariable', { name: 'SITE', scope: 'global', value: 'HQ' }); await m.ask('saveVariable', { name: 'SITE', scope: 'mesh', target: 'g1', value: 'Branch' });
    const { id } = await m.script({ code: '#### Title ####\n"#SITE# #DAYS#"', values: { DAYS: { label: 'Days', kind: 'Number', def: '14' } } });
    assert.deepEqual((await m.ask('load')).scripts[0].ask.map((a) => a.name), ['DAYS']);
    await assert.rejects(m.ask('start', { script: id, picks: ['a'], vals: { DAYS: 'x' } }), /number/);
    await m.ask('start', { script: id, picks: ['a'], vals: { DAYS: '7' } }); const vars = m.sent.a.at(-1).replaceVars; assert.deepEqual([vars.SITE, vars.DAYS], ['Branch', '7']);
});

test('a group or tag schedule includes devices that are added later, only where the owner may run scripts', async () => {
    const m = await mesh(), { id } = await m.script(), base = { script: id, recur: 'daily', interval: 1, startAt: now() + 60, wait: 1 };
    await m.ask('saveSchedule', { ...base, name: 'Group', mode: 'groups', picks: ['g1'] }); await m.ask('saveSchedule', { ...base, name: 'Tag', mode: 'tags', picks: ['Pilot'] });
    m.nodes.push({ _id: 'new', name: 'PC-NEW', meshid: 'g1', mtype: 2, agent: { id: 4 } });
    const due = () => m.rows.filter((r) => r.type === 'schedule').forEach((r) => { r.nextRun = now() - 1; }); due(); await m.plugin.queueRun();
    const jobs = (name) => m.rows.filter((r) => r.type === 'job' && r.scheduleId === m.rows.find((s) => s.name === name)._id).map((j) => j.node);
    assert.deepEqual(jobs('Group'), ['a', 'b', 'new']); assert.deepEqual(jobs('Tag'), ['a', 'c'], 'a Mac does not get a PowerShell script');
    due(); await m.plugin.queueRun(); assert.equal(jobs('Group').length, 3, 'no second job while the first is open');
    assert.ok(m.rows.filter((r) => r.type === 'schedule').every((r) => r.nextRun > now()));
    m.allowed['user//admin'] = ['view']; due(); await m.plugin.queueRun(); assert.match(m.rows.find((r) => r.name === 'Group').problem, /not allowed/);
    delete m.users['user//admin']; due(); await m.plugin.queueRun(); assert.match(m.rows.find((r) => r.name === 'Group').problem, /no longer exists/);
});

test('schedules can be paused, run now and only managed with access to all devices', async () => {
    const m = await mesh(), { id } = await m.script();
    await m.ask('saveSchedule', { script: id, name: 'S', picks: ['a', 'c'], recur: 'once', startAt: now() + 600 });
    const s = (await m.ask('load')).schedules[0]; assert.equal((await m.ask('load', {}, m.helper)).schedules[0].manage, false);
    await assert.rejects(m.ask('deleteSchedule', { id: s.id }, m.helper), /access to all/);
    await m.ask('pauseSchedule', { id: s.id, paused: true }); m.rows.find((r) => r.type === 'schedule').nextRun = now() - 1; await m.plugin.queueRun(); assert.ok(!m.rows.some((r) => r.type === 'run'));
    await m.ask('runSchedule', { id: s.id }); assert.equal(m.rows.filter((r) => r.type === 'run').length, 1);
    await assert.rejects(m.ask('saveSchedule', { script: id, picks: ['a'], recur: 'once', startAt: now() - 5 }), /future/);
});

test('deleted devices and converted schedules do not hide the schedule buttons', async () => {
    const m = await mesh(), { id } = await m.script(), row = async (user) => (await m.ask('load', {}, user)).schedules[0];
    await m.ask('saveSchedule', { script: id, name: 'S', picks: ['a', 'b'], recur: 'daily', startAt: now() + 600 });
    const s = m.rows.find((r) => r.type === 'schedule'); s.picks.push('gone'); s.byId = null; s.by = 'helper';
    assert.deepEqual([(await row()).manage, (await row()).count], [true, 2]); s.picks.push('c');
    assert.equal((await row(m.helper)).manage, true, 'the owner, found by name'); s.by = 'admin'; assert.equal((await row(m.helper)).manage, false, 'another user who cannot see every device');
    s.picks = ['gone']; s.by = 'left'; assert.equal(await row(), undefined); m.admin.siteadmin = 0xFFFFFFFF; assert.equal((await row()).manage, true); await m.ask('deleteSchedule', { id: s._id }); assert.equal(await row(), undefined);
});

test('a schedule that skips offline devices, or is deleted, leaves no device waiting', async () => {
    const m = await mesh(), { id } = await m.script(), base = { script: id, name: 'S', picks: ['a', 'b', 'c'], recur: 'daily', interval: 1, startAt: now() + 600, wait: 7 };
    const runNow = async () => { const s = m.rows.find((r) => r.type === 'schedule'); await m.ask('runSchedule', { id: s._id }); return s._id; }, jobs = () => m.rows.filter((r) => r.type === 'job');
    await m.ask('saveSchedule', base); const s = await runNow(); await m.agent('b', { pluginaction: 'jobStarted', jobId: jobs()[1]._id, scriptId: id }); delete m.wsagents.a; delete m.wsagents.b;
    const manual = await m.ask('start', { script: id, picks: ['c'], wait: 7 });
    assert.match((await m.ask('saveSchedule', { ...base, id: s, wait: 0 })).message, /2 waiting devices canceled/);
    assert.deepEqual(jobs().map((j) => [j.node, j.status]), [['a', 'canceled'], ['b', null], ['c', 'canceled'], ['c', null]], 'a started device and other runs are left alone');
    await m.ask('saveSchedule', { ...base, id: s }); await runNow(); assert.match((await m.ask('deleteSchedule', { id: s })).message, /2 waiting devices canceled/);
    assert.equal((await m.ask('run', { id: manual.id })).jobs[0].status, 'waiting');
});

test('only failures: successful devices are listed without a result', async () => {
    const m = await mesh(), { id } = await m.script(), run = await m.ask('start', { script: id, picks: ['a', 'b', 'c'], wait: 0, save: 'failed' });
    await m.ask('load'); await m.finish('a'); await m.finish('b', { errVal: 'bad', exitCode: 2 });
    assert.deepEqual(m.rows.filter((r) => r.type === 'job').map((j) => j.node), ['b']);
    const view = async () => (await m.ask('run', { id: run.id })).jobs.map((j) => [j.name, j.status]), counts = async () => (await m.ask('load')).runs[0].c;
    assert.deepEqual(await view(), [['PC-A', 'ok'], ['PC-B', 'failed'], ['PC-C', 'skipped']]); assert.deepEqual(await counts(), { ok: 1, no: 1, go: 0, wa: 0, other: 1 });
    await m.ask('retryRun', { id: run.id }); await m.finish('b'); assert.deepEqual(await counts(), { ok: 2, no: 0, go: 0, wa: 0, other: 1 }); assert.equal((await view())[1][1], 'ok');
    const csv = await m.plugin.runs.csv(m.admin, ''); assert.match(csv, /"PC-A","Succeeded"/); assert.match(csv, /"PC-C","Skipped"/); assert.deepEqual((await m.ask('run', { id: run.id }, m.helper)).jobs.map((j) => j.name), ['PC-A', 'PC-B']);
});

test('clear activity keeps scripts, schedules and open runs', async () => {
    const m = await mesh(), { id } = await m.script(); await m.ask('saveSchedule', { script: id, picks: ['a'], recur: 'daily', startAt: now() + 600 });
    await m.ask('start', { script: id, picks: ['a'] }); await m.finish('a'); await m.ask('start', { script: id, picks: ['c'], wait: 7 }); await m.ask('load');
    await assert.rejects(m.ask('clearActivity', {}, m.helper), /permission/); assert.match((await m.ask('clearActivity')).message, /1 finished run deleted/);
    const s = await m.ask('load'); assert.deepEqual([s.runs.length, s.runs[0].c.wa, s.scripts.length, s.schedules.length], [1, 1, 1, 1]); assert.equal(m.rows.filter((r) => r.type === 'job').length, 1);
});

test('several scripts or runs can be deleted at once; active ones are kept', async () => {
    const m = await mesh(), one = (await m.script()).id, two = (await m.script({ name: 'Two' })).id, three = (await m.script({ name: 'Three' })).id; assert.equal((await m.ask('load')).scripts[0].last, null);
    const r1 = await m.ask('start', { script: one, picks: ['a'] }); await m.finish('a'); const r2 = await m.ask('start', { script: two, picks: ['c'], wait: 7 });
    for (const request of ['deleteScripts', 'deleteRuns']) await assert.rejects(m.ask(request, { ids: [one, r1.id] }, m.helper), /permission/);
    assert.match((await m.ask('deleteRuns', { ids: [r1.id, r2.id] })).message, /1 run deleted\. 1 run kept/); await assert.rejects(m.ask('deleteRuns', { ids: [r2.id] }), /still waiting/);
    let s = await m.ask('load'); assert.deepEqual(s.runs.map((r) => r.id), [r2.id]); assert.ok(s.scripts.find((x) => x.id === one).last > 0, 'the last run time is kept');
    assert.match((await m.ask('deleteScripts', { ids: [one, two, three] })).message, /2 scripts deleted\. Still running or waiting for devices: Two\./); s = await m.ask('load'); assert.deepEqual(s.scripts.map((x) => x.name), ['Two']);
});

test('old results are deleted per run, and clearing also ends jobs of deleted devices', async () => {
    const m = await mesh(), { id } = await m.script(), run = await m.ask('start', { script: id, picks: ['a', 'c'], wait: 7 }); await m.finish('a');
    m.rows.find((r) => r.type === 'job' && r.node === 'a').completeTime = now() - 200 * 86400; await m.plugin.runs.clean(); assert.equal((await m.ask('run', { id: run.id })).jobs.length, 2, 'an open run stays complete');
    await m.plugin.queueRun(); m.nodes.splice(m.nodes.findIndex((n) => n._id === 'c'), 1); assert.match((await m.ask('clearActivity')).message, /^1 finished run deleted\.$/);
});

test('devices that were deleted from MeshCentral do not wait forever', async () => {
    const m = await mesh(), { id } = await m.script(), run = await m.ask('start', { script: id, picks: ['a', 'c'], wait: 7 }); await m.finish('a');
    m.nodes.splice(m.nodes.findIndex((n) => n._id === 'c'), 1); await m.plugin.queueRun(); assert.ok(m.rows.find((r) => r._id === run.id).finishedAt); assert.equal(m.rows.find((r) => r.node === 'c').jobState, 'deleted');
});

test('email: only when asked, once per run, through the MeshCentral mail server', async () => {
    const m = await mesh(), { id } = await m.script(); await m.ask('saveSettings', { mail: 'failed', mailTo: 'it@example.com; ops@example.com', timeLimit: 3600, wait: 7, keep: 90 });
    await m.ask('start', { script: id, picks: ['a'], mail: 'failed' }); await m.finish('a'); assert.equal(m.mails.length, 0);
    await m.ask('start', { script: id, picks: ['a'], mail: 'failed' }); await m.finish('a', { errVal: 'secret output', exitCode: 3 });
    assert.equal(m.mails.length, 1); assert.equal(m.mails[0].to, 'it@example.com, ops@example.com'); assert.match(m.mails[0].text, /PC-A: Failed, exit code 3/); assert.doesNotMatch(m.mails[0].text, /secret output/);
    await assert.rejects(m.ask('saveSettings', { mail: 'always', mailTo: 'nope' }), /not an email/);
});

test('scripts: versions, unique names, delete protection', async () => {
    const m = await mesh(), { id } = await m.script(); await m.ask('saveScript', { id, name: 'Clean', type: 'ps1', code: '"two"', folder: 'Care\\Weekly' });
    let s = await m.ask('script', { id }); assert.deepEqual([s.versions.map((v) => v.n), s.folder], [[2, 1], 'Care/Weekly']); assert.equal((await m.ask('version', { id: s.versions[1].id })).code, '"hi"');
    await m.ask('saveScript', { id, name: 'Clean 2', type: 'ps1', code: '"two"' }); s = await m.ask('script', { id }); assert.equal(s.versions.length, 2, 'a new name is not a new version');
    await assert.rejects(m.script({ name: 'clean 2' }), /has this name/);
    await m.ask('start', { script: id, picks: ['a'] }); await assert.rejects(m.ask('deleteScripts', { ids: [id] }), /still running/i);
    await m.finish('a'); await m.ask('deleteScripts', { ids: [id] }); assert.equal((await m.ask('load')).runs[0].name, 'Clean 2', 'results are kept');
});

test('only a change of the code makes a version', async () => {
    const m = await mesh({ rows: [{ _id: 'old', type: 'script', name: 'Old', content: 'a\r\nb', filetype: 'ps1', path: 'Shared', domain: '' }] }), save = (extra) => m.ask('saveScript', { id: 'old', name: 'Old', type: 'ps1', code: 'a\nb', ...extra });
    await save({ limit: 600, desc: 'x' }); let s = await m.ask('script', { id: 'old' }); assert.deepEqual([s.versions.length, s.limit], [0, 600]);
    await save({ code: 'c' }); s = await m.ask('script', { id: 'old' }); assert.deepEqual(s.versions.map((v) => [v.n, v.note]), [[2, 'Changed'], [1, 'Original']]);
});

test('CSV has device names and cannot start formulas', async () => {
    const m = await mesh(), { id } = await m.script(), run = await m.ask('start', { script: id, picks: ['a'] }); await m.finish('a', { retVal: '=cmd()' });
    const csv = await m.plugin.runs.csv(m.admin, '', run.id); assert.match(csv, /"PC-A","Succeeded","0"/); assert.match(csv, /"'=cmd\(\)"/);
});

test('a previous copy of the plugin gets no more work after an upgrade', async () => {
    const m = await mesh(), old = { getPendingJobs: async () => ['job'], getSchedulesDueForJob: async () => ['schedule'] }, server = m.plugin.meshServer;
    server.args = {}; server.parentpath = '.'; server.getConfigFilePath = (name) => name; server.pluginHandler = { scripttask_db: old };
    try { m.plugin.server_startup(); } catch (error) { /* No database in this test. */ }
    assert.deepEqual([await old.getPendingJobs(), await old.getSchedulesDueForJob()], [[], []]);
});

test('schedule times keep the clock time and week pattern', () => {
    const all = (s, n) => { const out = []; let t = s.startAt - 1; while (out.length < n && (t = timing.next(s, t)) != null) out.push(new Date(t * 1000).toISOString().slice(0, 16)); return out; };
    assert.deepEqual(all({ recur: 'daily', interval: 1, startAt: sec('2027-03-13T22:00:00Z'), zone: 'America/New_York' }, 3), ['2027-03-13T22:00', '2027-03-14T21:00', '2027-03-15T21:00']);
    assert.deepEqual(all({ recur: 'weekly', interval: 2, daysOfWeek: [0, 6], startAt: sec('2027-01-02T12:00:00Z'), zone: 'UTC', endAt: sec('2027-01-20T00:00:00Z') }, 9), ['2027-01-02T12:00', '2027-01-03T12:00', '2027-01-16T12:00', '2027-01-17T12:00']);
    assert.equal(timing.next({ recur: 'hourly', interval: 6, startAt: 0 }, 21600), 43200); assert.equal(timing.next({ recur: 'once', startAt: 5 }, 5), null);
});

test('data from version 1 is converted once, without losing results', async () => {
    const t = now(), job = (id, o) => ({ _id: id, type: 'job', scriptId: 's', scriptName: 'Clean', runBy: 'admin', node: id, queueTime: t - 500, dontQueueUntil: t - 500, dispatchTime: t - 490, completeTime: t - 400, returnVal: 'x', errorVal: null, jobSchedule: null, ...o });
    const plan = (id, node, o) => ({ _id: id, type: 'jobSchedule', scriptId: 's', scheduledBy: 'admin', recur: 'daily', interval: 1, startAt: t - 86000, endAt: null, node, deploymentId: 'd', timeLimit: 900, ...o });
    const rows = [{ _id: 's', type: 'script', name: 'Clean', content: 'x', filetype: 'ps1', path: 'Shared' }, { _id: 'v', type: 'variable', name: 'A', scope: 'global', value: '1' },
        job('j1'), job('j2', { errorVal: 'bad', queueTime: t - 498 }), job('j3', { queueTime: t - 100, completeTime: null }), job('j4', { completeTime: t - 1, jobState: 'expired' }),
        job('p1wait', { node: 'a', jobSchedule: 'p1', completeTime: null, dispatchTime: null, dontQueueUntil: t - 300 }), plan('p1', 'a'), plan('p2', 'b'), plan('p3', 'c', { deploymentId: 'over', recur: 'once' }), job('p1next', { jobSchedule: 'p1', dispatchTime: null, completeTime: null, dontQueueUntil: t + 400 }), job('p1old', { jobSchedule: 'p1' }), job('p2old', { jobSchedule: 'p2' })];
    const db = database(rows); await db.ready; const done = await migrate(db, t);
    assert.deepEqual(done, { runs: 4, jobs: 7, schedules: 1 });
    const by = (id) => rows.find((r) => r._id === id); assert.equal(by('j1').runId, by('j2').runId); assert.notEqual(by('j1').runId, by('j3').runId); assert.equal(by('p1old').runId, by('p2old').runId);
    assert.deepEqual(['j1', 'j2', 'j3', 'j4'].map((id) => by(id).status), ['ok', 'failed', undefined, 'skipped']); assert.equal(by('j1').returnVal, 'x'); assert.equal(by('p1next'), undefined);
    const s = rows.find((r) => r.type === 'schedule'); assert.deepEqual([s.picks, s.timeLimit, s.nextRun], [['a', 'b'], 900, t - 86000 + 86400]); assert.equal(rows.filter((r) => r.type === 'oldJobSchedule').length, 3);
    assert.equal(s.lastRunId, by('p1old').runId); assert.equal(by('p1wait').scheduleId, s._id, 'the old waiting job blocks a second one');
    assert.equal(await migrate(db, t), null); assert.equal(rows.filter((r) => r.type === 'run').length, 4);
});

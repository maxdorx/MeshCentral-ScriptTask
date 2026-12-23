'use strict';

// Version 2 groups jobs into runs and keeps one record per schedule. Existing data
// is converted once. Nothing is lost: results stay, and the old schedule records
// are kept under the type "oldJobSchedule".
const { createHash } = require('crypto');
const timing = require('./timing');

function deployment(schedule) {
    if (schedule.deploymentId) return schedule.deploymentId;
    const days = Array.isArray(schedule.daysOfWeek) ? schedule.daysOfWeek.map(Number).sort() : [];
    return 'legacy-' + createHash('sha256').update(JSON.stringify([String(schedule.scriptId), schedule.scheduledBy, schedule.recur, Number(schedule.interval) || 1,
        Number(schedule.startAt), schedule.endAt == null ? null : Number(schedule.endAt), days])).digest('hex');
}

module.exports = async function migrate(db, now) {
    if (await db.getDBVersion() >= 2) return null;
    const file = db.scriptFile, schedules = await file.find({ type: 'jobSchedule' }).toArray(), byId = new Map(schedules.map((s) => [String(s._id), s]));

    // 1. A status for every finished job.
    const open = { type: 'job', status: { $exists: false }, completeTime: { $gt: 0 } };
    for (const [state, status] of [['canceled', 'canceled'], ['expired', 'skipped'], ['timeout', 'timeout'], ['interrupted', 'interrupted'], ['stopped', 'canceled']]) await file.updateMany({ ...open, jobState: state }, { $set: { status } });
    await file.updateMany({ $and: [open, { errorVal: { $exists: true } }, { errorVal: { $ne: null } }] }, { $set: { status: 'failed' } });
    await file.updateMany(open, { $set: { status: 'ok' } });

    // 2. Jobs that wait for the next scheduled time are created again by the new schedules.
    await file.deleteMany({ type: 'job', runId: { $exists: false }, jobSchedule: { $ne: null }, completeTime: null, dispatchTime: null, dontQueueUntil: { $gt: now } });

    // The first versions saved the script of a job as text, also on MongoDB.
    const texts = new Set((await file.find({ type: 'job', runId: { $exists: false } }).project({ scriptId: 1 }).toArray()).map((job) => job.scriptId).filter((id) => typeof id === 'string'));
    for (const id of texts) { let real; try { real = db.toId(id); } catch (error) { continue; } if (typeof real !== 'string') await file.updateMany({ type: 'job', scriptId: id }, { $set: { scriptId: real } }); }

    // 3. Jobs that were started together become one run.
    const jobs = (await file.find({ type: 'job', runId: { $exists: false } })
        .project({ scriptId: 1, scriptName: 1, runBy: 1, jobSchedule: 1, queueTime: 1, dontQueueUntil: 1, dispatchTime: 1, completeTime: 1, timeLimit: 1, domain: 1 }).toArray())
        .sort((a, b) => a.queueTime - b.queueTime);
    const groups = [], last = new Map(), newest = new Map();
    for (const job of jobs) {
        const schedule = byId.get(String(job.jobSchedule)), scheduled = job.jobSchedule != null;
        const key = [job.domain || '', job.scriptId, job.runBy, scheduled ? 'S' + (schedule ? deployment(schedule) : '') + job.dontQueueUntil : ''].join('|');
        let group = last.get(key);
        if (!group || (!scheduled && job.queueTime - group.time > 10)) { group = { jobs: [], scheduled, plan: schedule ? (schedule.domain || '') + '|' + deployment(schedule) : null }; groups.push(group); last.set(key, group); }
        group.time = job.queueTime; group.jobs.push(job);
    }
    for (const group of groups) {
        const first = group.jobs[0], done = group.jobs.every((job) => job.completeTime != null);
        const added = await file.insertOne({ type: 'run', domain: first.domain || '', scriptId: String(first.scriptId), scriptName: first.scriptName || '', by: first.runBy || '', scheduleId: null, scheduleName: group.scheduled ? 'Schedule' : null,
            at: Math.min(...group.jobs.map((job) => job.dispatchTime || job.dontQueueUntil || job.queueTime)), timeLimit: first.timeLimit || 86400, wait: 30, mail: 'never', vals: {},
            finishedAt: done ? Math.max(...group.jobs.map((job) => job.completeTime)) : null });
        await file.updateMany({ _id: { $in: group.jobs.map((job) => job._id) } }, { $set: { runId: String(added.insertedId) } });
        const time = Math.max(...group.jobs.map((job) => job.dispatchTime || 0));
        if (group.plan && time && time >= ((newest.get(group.plan) || {}).time || 0)) newest.set(group.plan, { time, id: String(added.insertedId) });
    }

    // 4. One schedule for all its devices.
    const sets = new Map();
    for (const schedule of schedules) { const id = (schedule.domain || '') + '|' + deployment(schedule); if (!sets.has(id)) sets.set(id, []); sets.get(id).push(schedule); }
    let kept = 0;
    for (const [id, rows] of sets) {
        const s = rows[0], script = (await db.get(s.scriptId))[0];
        const plan = { recur: s.recur, interval: Number(s.interval) || 1, startAt: Number(s.startAt), endAt: s.endAt == null ? null : Number(s.endAt), daysOfWeek: (s.daysOfWeek || []).map(Number), zone: '' };
        const nextRun = timing.next(plan, now);
        if (script && nextRun != null && !(await file.find({ type: 'schedule', legacyId: id }).toArray()).length) {
            kept++;
            const added = await file.insertOne({ type: 'schedule', legacyId: id, domain: s.domain || '', name: script.name, scriptId: String(s.scriptId), mode: 'devices', picks: [...new Set(rows.map((row) => row.node))], vals: {},
                ...plan, wait: 30, timeLimit: s.timeLimit || 86400, mail: 'never', paused: rows.every((row) => row.paused === true), nextRun, lastRunId: (newest.get(id) || {}).id || null, by: s.scheduledBy || '', byId: null });
            // A device that still has an old job waiting does not get a second one.
            const ids = rows.map((row) => row._id);
            await file.updateMany({ type: 'job', jobSchedule: { $in: ids.concat(ids.map(String)) }, completeTime: null }, { $set: { scheduleId: String(added.insertedId) } });
        }
        await file.updateMany({ _id: { $in: rows.map((row) => row._id) } }, { $set: { type: 'oldJobSchedule' } });
    }
    await db.updateDBVersion(2);
    return { runs: groups.length, jobs: jobs.length, schedules: kept };
};

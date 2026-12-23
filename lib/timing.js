'use strict';

// Works out when a schedule runs next. All times are seconds since 1970. Days and
// weeks follow the clock of the schedule's time zone, also when daylight saving changes.
const DAY = 86400000;

function offset(zone, ms) {
    try {
        const parts = {};
        new Intl.DateTimeFormat('en-US', { timeZone: zone || undefined, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
            .formatToParts(new Date(ms)).forEach((part) => { parts[part.type] = Number(part.value); });
        return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(ms / 1000) * 1000;
    } catch (error) { return zone ? offset('', ms) : 0; }
}

function next(schedule, after) {
    const start = schedule.startAt, every = Math.max(1, schedule.interval || 1), zone = schedule.zone;
    let found = null;
    if (schedule.recur === 'once') found = start > after ? start : null;
    else if (schedule.recur === 'minutes' || schedule.recur === 'hourly') {
        const step = every * (schedule.recur === 'minutes' ? 60 : 3600);
        found = start > after ? start : start + (Math.floor((after - start) / step) + 1) * step;
    } else if (schedule.recur === 'daily' || schedule.recur === 'weekly') {
        const local = start * 1000 + offset(zone, start * 1000), firstDay = Math.floor(local / DAY), clock = local - firstDay * DAY;
        const week = (day) => Math.floor((day + 3) / 7); // Weeks start on Monday.
        const days = (schedule.daysOfWeek || []).map(Number);
        const from = Math.max(firstDay, Math.floor((after * 1000 + offset(zone, after * 1000)) / DAY) - 1);
        for (let day = from; day <= from + every * 7 + 8; day++) {
            if (schedule.recur === 'daily' ? (day - firstDay) % every : (week(day) - week(firstDay)) % every || !days.includes((day + 4) % 7)) continue;
            const wall = day * DAY + clock, time = Math.floor((wall - offset(zone, wall - offset(zone, wall))) / 1000);
            if (time > after && time >= start) { found = time; break; }
        }
    }
    return found != null && schedule.endAt != null && found > schedule.endAt ? null : found;
}

module.exports = { next };

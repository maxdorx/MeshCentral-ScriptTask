'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'modules_meshcore', 'scripttask.js'), 'utf8');

// The agent module with a stand-in for the device: files and processes are only recorded.
function device(store = {}) {
    const files = {}, sent = [], children = [];
    const modules = {
        SimpleDataStore: { Shared: () => ({ Get: (k) => store[k] ?? null, Put: (k, v) => { store[k] = typeof v === 'object' ? JSON.stringify(v) : v; }, Delete: (k) => { delete store[k]; }, get Keys() { return Object.keys(store); } }) },
        fs: { writeFileSync: (n, c) => { files[n] = c; }, readFileSync: (n) => { if (!(n in files)) throw new Error('missing'); return files[n]; }, unlinkSync: (n) => { delete files[n]; }, existsSync: () => true },
        child_process: { execFile(program, args) {
            const on = {}, child = { program, args, pid: children.length + 10, input: '', stdin: { write: (t) => { child.input += t; } }, on: (n, f) => { on[n] = f; },
                stderr: { on: (n, f) => { on.err = f; } }, stdout: { on() {} }, end(code, output, error) { if (output != null) files[/ > (?:\.\\)?(\S+)|Out-File (\S+)/.exec(child.input).slice(1).find(Boolean)] = output; if (error) on.err(error); on.exit(code); } };
            children.push(child); return child;
        } }
    };
    const timers = [], sandbox = { module: { exports: {} }, require: (n) => modules[n], process: { platform: 'win32', env: { windir: 'C:\\Windows' } }, setTimeout: (f, ms) => timers.push({ f, ms }), clearTimeout() {}, Date, Math, JSON };
    vm.runInNewContext(source, sandbox);
    const mesh = { SendCommand: (m) => sent.push(JSON.parse(JSON.stringify(m))) };
    const raw = (args, rights, sessionid, parent) => sandbox.module.exports.consoleaction(args, rights, sessionid, parent === undefined ? mesh : parent), call = (args) => raw({ action: 'plugin', plugin: 'scripttask', ...args });
    const script = (content, filetype = 'ps1') => call({ pluginaction: 'cacheScript', script: { _id: 's', filetype, content, contentHash: 'h' } });
    const trigger = (extra) => call({ pluginaction: 'triggerJob', jobId: 'j', scriptId: 's', scriptHash: 'h', dispatchTime: 5, ...extra });
    return { raw, store, files, sent, children, timers, call, script, trigger, last: () => sent.at(-1) };
}

test('output, error text and exit code are all reported', () => {
    const d = device(); d.script('x'); d.trigger();
    assert.equal(d.last().pluginaction, 'jobStarted');
    d.children[0].end(5, '\ufeffbefore\r\n');
    assert.deepEqual([d.last().retVal, d.last().errVal, d.last().exitCode], ['before', 'The script ended with exit code 5.', 5]);
    const e = device(); e.script('x'); e.trigger(); e.children[0].end(0, 'part', 'Access denied');
    assert.deepEqual([e.last().retVal, e.last().errVal, e.last().exitCode], ['part', 'Access denied', 0]);
    const ok = device(); ok.script('x'); ok.trigger(); ok.children[0].end(0, '');
    assert.deepEqual([ok.last().retVal, ok.last().errVal], ['Success', null]);
    assert.deepEqual(Object.keys(ok.files), []);
});

test('a job runs once: repeats while running, after the result and after a restart never start it again', () => {
    const d = device(); d.script('x'); d.trigger(); d.trigger();
    assert.equal(d.children.length, 1); assert.equal(d.last().pluginaction, 'jobStarted');
    d.children[0].end(0, 'done'); d.trigger();
    assert.equal(d.children.length, 1); assert.equal(d.last().retVal, 'done');
    d.call({ pluginaction: 'jobStored', jobId: 'j' });
    assert.equal(Object.keys(d.store).filter((k) => k.includes('_job_')).length, 0);
    const before = device(); before.script('x'); before.trigger();
    const after = device(before.store); after.trigger();
    assert.equal(after.children.length, 0); assert.equal(after.last().jobState, 'interrupted'); assert.match(after.last().errVal, /not started again/);
});

test('the time limit and a stop request end the script and everything it started', () => {
    const d = device(); d.script('x'); d.trigger({ timeLimit: 900 });
    assert.equal(d.timers[0].ms, 900000); d.timers[0].f();
    assert.match(d.children[1].program, /taskkill/); assert.ok(d.children[1].args.includes('/T'));
    d.children[0].end(1, 'part');
    assert.deepEqual([d.last().jobState, d.last().retVal, d.last().exitCode], ['timeout', 'part', null]);
    const s = device(); s.script('x'); s.trigger(); s.call({ pluginaction: 'stopJob', jobId: 'j' }); s.children[0].end(1, '');
    assert.equal(s.last().jobState, 'stopped');
});

test('only the server can start or stop a script', () => {
    const d = device(), script = { pluginaction: 'cacheScript', script: { _id: 's', filetype: 'ps1', content: 'x', contentHash: 'h' } }, job = { pluginaction: 'triggerJob', jobId: 'j', scriptId: 's', scriptHash: 'h' }, message = { action: 'plugin', plugin: 'scripttask' };
    const routed = { userid: 'user//viewer', username: 'viewer', sessionid: 'abc', rights: 256 };
    for (const part of [script, job]) {
        d.raw({ ...message, ...part, ...routed }, 256, 'abc'); d.raw({ ...message, ...part, ...routed, _: ['scripttask', part.pluginaction] }, 256, 'abc'); // a browser
        d.raw({ ...message, ...part }, null, null, {}); // a relay tunnel
        d.raw({ ...part, _: ['scripttask', part.pluginaction] }, 0xFFFFFFFF, 'abc'); // the agent console
    }
    assert.equal(d.children.length, 0); assert.deepEqual(Object.keys(d.store), []); assert.deepEqual(d.sent, []);
    d.script('x'); d.raw({ ...message, ...job, ...routed }, 256, 'abc'); assert.equal(d.children.length, 0);
    d.trigger(); assert.equal(d.children.length, 1); d.raw({ ...message, ...routed, pluginaction: 'stopJob', jobId: 'j' }, 256, 'abc'); assert.equal(d.children.length, 1);
    assert.match(d.raw({ _: ['scripttask', 'clearCache'] }, 0xFFFFFFFF, 'abc'), /cleared/);
});

test('only #NAME# is replaced; comments and colors stay as written', () => {
    const text = '#### Clean up ####\nGet-Date # one # two\n$c = "#ff0000", "#00ff00"\n"#SITE# #NONE#"';
    const d = device(); d.script(text); d.trigger({ replaceVars: { SITE: 'a$&b' } });
    const file = Object.keys(d.files).find((n) => n.endsWith('.ps1'));
    assert.equal(d.files[file], '#### Clean up ####\nGet-Date # one # two\n$c = "#ff0000", "#00ff00"\n"a$&b VAR_NOT_FOUND"');
});

test('values for a script are never written to the device', () => {
    const d = device(); d.script('#PASS#'); d.trigger({ replaceVars: { PASS: 'hunter2' } });
    assert.doesNotMatch(JSON.stringify(d.store), /hunter2/);
    d.children[0].end(0, 'x'); assert.doesNotMatch(JSON.stringify(d.store), /hunter2/);
});

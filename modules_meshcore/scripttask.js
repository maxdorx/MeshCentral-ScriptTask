/** 
* @description MeshCentral ScriptTask plugin
* @author Ryan Blenis
* @copyright 
* @license Apache-2.0
*/

"use strict";
var mesh;
var obj = this;
var _sessionid;
var isWsconnection = false;
var wscon = null;
var db = require('SimpleDataStore').Shared();
var pendingDownload = [];
var debug_flag = false;
var running = {};                 // jobId -> { job, child, timer }
var JOB = 'pluginScriptTask_job_';
var MAX_TEXT = 512 * 1024;        // longest output or error text sent to the server

var dbg = function(str) {
    if (debug_flag !== true) return;
    var fs = require('fs');
    var logStream = fs.createWriteStream('scripttask.txt', {'flags': 'a'});
    // use {'flags': 'a'} to append and {'flags': 'w'} to erase and write a new file
    logStream.write('\n'+new Date().toLocaleString()+': '+ str);
    logStream.end('\n');
}

// Jobs come only from the MeshCentral server itself. MeshCentral also passes on
// messages from browsers and relay tunnels; those have a user or a session.
function trusted(args, rights, sessionid, parent) {
    if (!parent || typeof parent.SendCommand != 'function') return false;
    if (rights != null || sessionid != null) return false;
    return args.userid === undefined && args.username === undefined && args.sessionid === undefined && args.rights === undefined;
}

function consoleaction(args, rights, sessionid, parent) {
    if (args.action !== undefined) {
        if (!trusted(args, rights, sessionid, parent)) return;
        delete args['_'];
    } else if (['clearAll', 'clearCache', 'debug', 'getPendingJobs'].indexOf(args['_'] ? args['_'][1] : null) < 0) {
        return 'Commands: clearAll, clearCache, debug, getPendingJobs'; // The agent console
    }
    isWsconnection = false;
    wscon = parent;
    var _sessionid = sessionid;
    if (typeof args['_'] == 'undefined') {
      args['_'] = [];
      args['_'][1] = args.pluginaction;
      args['_'][2] = null;
      args['_'][3] = null;
      args['_'][4] = null;
      isWsconnection = true;
    }
    
    var fnname = args['_'][1];
    mesh = parent;
    
    switch (fnname) {
        case 'triggerJob':
            var jObj = { 
                jobId: args.jobId,
                scriptId: args.scriptId,
                replaceVars: args.replaceVars,
                scriptHash: args.scriptHash,
                timeLimit: args.timeLimit,
                dispatchTime: args.dispatchTime
            };
            // The server repeats a job until it has the result. A job that already
            // started on this device is never started a second time.
            if (answerKnownJob(jObj)) return;
            var sObj = getScriptFromCache(jObj.scriptId);
            if (sObj == null || sObj.contentHash != jObj.scriptHash) {
                // get from the server, then run
                pendingDownload = pendingDownload.filter(function(pd) { return pd.jobId != jObj.jobId; });
                pendingDownload.push(jObj);
                mesh.SendCommand({ 
                    "action": "plugin", 
                    "plugin": "scripttask",
                    "pluginaction": "getScript",
                    "scriptId": jObj.scriptId, 
                    "sessionid": _sessionid,
                    "tag": "console"
                });
            } else {
                // ready to run
                runScript(sObj, jObj);
            }
        break;
        case 'cacheScript':
            var script = args.script;
            cacheScript(script);
            var ready = pendingDownload.filter(function(pd) { return pd.scriptId == script._id && pd.scriptHash == script.contentHash; });
            pendingDownload = pendingDownload.filter(function(pd) { return pd.scriptId != script._id; });
            ready.forEach(function(pd) { if (!answerKnownJob(pd)) runScript(script, pd); });
        break;
        case 'jobStored':
            // The server has the result, or no longer wants it.
            if (!running[args.jobId]) forgetJob(args.jobId);
        break;
        case 'stopJob':
            pendingDownload = pendingDownload.filter(function(pd) { return pd.jobId != args.jobId; });
            if (running[args.jobId]) { running[args.jobId].reason = 'stopped'; stopProcess(running[args.jobId]); }
        break;
        case 'clearAll':
            clearCache();
            mesh.SendCommand({ 
                "action": "plugin", 
                "plugin": "scripttask",
                "pluginaction": "clearAllPendingJobs",
                "sessionid": _sessionid,
                "tag": "console"
            });
            return 'Cache cleared. All pending jobs cleared.';
        break;
        case 'clearCache':
            clearCache();
            return 'The script cache has been cleared';
        break;
        case 'debug':
            debug_flag = (debug_flag) ? false : true;
            var str = (debug_flag) ? 'on' : 'off';
            return 'Debugging is now ' + str;
        break;
        case 'getPendingJobs':
            var ret = '';
            if (pendingDownload.length == 0) return "No jobs pending script download";
            pendingDownload.forEach(function(pd, k) {     
                ret += 'Job ' + k + ': ' + 'JobID: ' + pd.jobId + ' ScriptID: ' + pd.scriptId;
            });
            return ret;
        break;
        default:
            dbg('Unknown action: '+ fnname + ' with data ' + JSON.stringify(args));
        break;
    }
}

function send(action, job, extra) {
    var message = { action: 'plugin', plugin: 'scripttask', pluginaction: action, jobId: job.jobId, scriptId: job.scriptId, dispatchTime: job.dispatchTime, sessionid: _sessionid, tag: 'console' };
    if (extra) Object.keys(extra).forEach(function(key) { message[key] = extra[key]; });
    mesh.SendCommand(message);
}

// What this device knows about a job survives an agent or computer restart:
// { started } while it runs, { result } until the server confirms the result.
function readJob(id) {
    var value = db.Get(JOB + id);
    if (value == null || value == '') return null;
    try { return JSON.parse(value); } catch (e) { return null; }
}
// The values for a script can hold passwords, so they are not written to the device's disk.
function writeJob(id, value) { db.Put(JOB + id, JSON.stringify(value, function(key, item) { return key == 'replaceVars' ? undefined : item; })); }
function forgetJob(id) { try { db.Put(JOB + id, ''); db.Delete(JOB + id); } catch (e) { } }

// Entries the server never confirmed, for example because the job was deleted.
function forgetOldJobs() {
    try {
        var limit = Math.floor(Date.now() / 1000) - 30 * 86400;
        db.Keys.forEach(function(key) {
            if (key.indexOf(JOB) !== 0 || running[key.substring(JOB.length)]) return;
            var known = readJob(key.substring(JOB.length));
            if (known && (known.started || (known.result && known.result.endTime) || 0) < limit) forgetJob(key.substring(JOB.length));
        });
    } catch (e) { }
}

function answerKnownJob(job) {
    if (running[job.jobId]) { send('jobStarted', running[job.jobId].job); return true; }
    var known = readJob(job.jobId);
    if (known == null) return false;
    if (known.result) { send('jobComplete', known.job, known.result); return true; }
    // It was started, but neither the script nor its result is here any more.
    finalizeJob(known.job || job, { state: 'interrupted' });
    return true;
}

function limitText(value) {
    value = String(value == null ? '' : value);
    if (value.charCodeAt(0) === 0xFEFF) value = value.substring(1);
    value = value.trim();
    return value.length > MAX_TEXT ? value.substring(0, MAX_TEXT) + '\n[Shortened: the text is ' + value.length + ' characters long.]' : value;
}

// result: { out, err, code, state }. state is set when the script did not end by itself.
function finalizeJob(job, result) {
    var entry = running[job.jobId];
    if (entry && entry.timer) { try { clearTimeout(entry.timer); } catch (e) { } }
    delete running[job.jobId];
    var out = limitText(result.out), err = result.err;
    if (err != null && err.stack != null) err = err.stack;
    err = limitText(err);
    var failed = result.state != null || err != '' || (result.code != null && result.code !== 0);
    if (failed && err == '') err = { timeout: 'Stopped after the time limit.', stopped: 'Stopped by a user.',
        interrupted: 'The device or its agent restarted before the script finished. The script was not started again.' }[result.state] || ('The script ended with exit code ' + result.code + '.');
    var message = { retVal: out != '' ? out : (failed ? null : 'Success'), errVal: failed ? err : null, exitCode: result.code == null ? null : result.code, jobState: result.state || null, endTime: Math.floor(Date.now() / 1000) };
    writeJob(job.jobId, { job: job, result: message });
    send('jobComplete', job, message);
}

function removeFiles(files) {
    var fs = require('fs');
    files.forEach(function(name) { try { fs.unlinkSync(name); } catch (e) { } });
}
function readText(name) {
    try { return require('fs').readFileSync(name, 'utf8').toString(); } catch (e) { return ''; }
}

// Ends the script and every program it started.
function stopProcess(entry) {
    try {
        if (process.platform == 'win32') {
            var killer = require('child_process').execFile(process.env['windir'] + '\\system32\\taskkill.exe', ['taskkill', '/PID', '' + entry.child.pid, '/T', '/F']);
            killer.stdout.on('data', function() { });
            killer.stderr.on('data', function() { });
            entry.killer = killer;
        } else {
            var sh = require('child_process').execFile('/bin/sh', ['sh']);
            sh.stdout.on('data', function() { });
            sh.stderr.on('data', function() { });
            sh.stdin.write('stop() { for c in $(ps -A -o pid= -o ppid= | awk -v p="$1" \'$2 == p { print $1 }\'); do stop $c; done; kill -9 $1 2>/dev/null; }\nstop ' + entry.child.pid + '\nexit\n');
            entry.killer = sh;
        }
    } catch (e) { dbg('Could not stop the script: ' + e); }
}

// Starts a shell, sends it the given lines and reports when it ends.
function runShell(job, program, programArgs, lines, output, files) {
    var child;
    try { child = require('child_process').execFile(program, programArgs); } catch (e) { removeFiles(files); throw e; }
    var entry = { job: job, child: child, reason: null, timer: null }, errors = '', ended = false;
    running[job.jobId] = entry;
    child.stderr.on('data', function(chunk) { if (errors.length <= MAX_TEXT) errors += chunk; });
    child.stdout.on('data', function(chunk) { });
    child.on('exit', function(code) {
        if (ended) return;
        ended = true;
        var out = readText(output);
        removeFiles(files);
        // Windows returns exit codes as unsigned numbers.
        if (typeof code == 'number' && code > 0x7FFFFFFF) code = code - 0x100000000;
        finalizeJob(job, { out: out, err: errors, code: entry.reason ? null : code, state: entry.reason });
    });
    if (job.timeLimit > 0) entry.timer = setTimeout(function() { entry.timer = null; entry.reason = 'timeout'; stopProcess(entry); }, job.timeLimit * 1000);
    lines.forEach(function(line) { child.stdin.write(line); });
}

function unixFolder() {
    var fs = require('fs'), path = '';
    ['/usr/local/mesh', '/tmp', '/usr/local/mesh_services/meshagent', '/var/tmp'].forEach(function(p) {
        if (path == '' && fs.existsSync(p)) { path = p; }
    });
    return path + '/';
}
function fileName() { return 'st' + Math.random().toString(32).replace('0.', ''); }

function runPowerShell(content, job) {
    if (process.platform != 'win32') return runPowerShellNonWin(content, job);
    var name = fileName(), script = name + '.ps1', output = name + '.txt';
    require('fs').writeFileSync(script, content);
    runShell(job, process.env['windir'] + '\\system32\\WindowsPowerShell\\v1.0\\powershell.exe', ['-NoLogo', '-NoProfile', '-ExecutionPolicy Bypass'], [
        '.\\' + script + ' | Out-File ' + output + ' -Encoding UTF8; $stOk = $?; $stCode = $LASTEXITCODE\r\n',
        'exit $(if ($stOk) { 0 } elseif ($stCode) { $stCode } else { 1 })\r\n'
    ], output, [script, output]);
}

function runPowerShellNonWin(content, job) {
    var found = '', child = require('child_process').execFile('/bin/sh', ['sh']);
    child.stdout.on('data', function(chunk) { found += chunk; });
    child.stderr.on('data', function(chunk) { });
    child.stdin.write('command -v pwsh\nexit\n');
    child.waitExit();
    found = found.trim();
    if (found == '') { finalizeJob(job, { err: 'PowerShell is not installed.' }); return; }
    runUnix('#!' + found + '\n' + content.split('\r\n').join('\n').split('\r').join('\n'), job, '.ps1');
}

function runBat(content, job) {
    if (process.platform != 'win32') { finalizeJob(job, { err: 'Batch scripts run on Windows only.' }); return; }
    var name = fileName(), script = name + '.bat', output = name + '.txt';
    require('fs').writeFileSync(script, content);
    runShell(job, process.env['windir'] + '\\system32\\cmd.exe', undefined, [
        'call .\\' + script + ' > ' + output + ' < nul\r\n',
        'exit %errorlevel%\r\n'
    ], output, [script, output]);
}

function runBash(content, job) {
    if (process.platform == 'win32') { finalizeJob(job, { err: 'Bash scripts run on macOS and Linux only.' }); return; }
    runUnix(content, job, '.sh');
}

function runUnix(content, job, extension) {
    var path = unixFolder(), name = fileName(), script = name + extension, output = name + '.txt';
    require('fs').writeFileSync(path + script, content);
    runShell(job, '/bin/sh', ['sh'], [
        'cd ' + path + '\n',
        'chmod a+x ' + script + '\n',
        './' + script + ' > ' + output + ' < /dev/null\n',
        'exit $?\n'
    ], path + output, [path + script, path + output]);
}

// Replaces #NAME#. Only names count: other text between two # characters, such
// as comments and color codes, is left alone.
function fillVariables(content, values) {
    values = values || {};
    Object.getOwnPropertyNames(values).forEach(function(key) { content = content.split('#' + key + '#').join(String(values[key])); });
    return content.replace(/#[A-Za-z_][A-Za-z0-9_:.\-]*#/g, 'VAR_NOT_FOUND');
}

function runScript(sObj, job) {
    if (running[job.jobId]) return;
    forgetOldJobs();
    writeJob(job.jobId, { job: job, started: Math.floor(Date.now() / 1000) });
    send('jobStarted', job);
    try {
        var content = fillVariables(String(sObj.content || ''), job.replaceVars);
        if (sObj.filetype == 'ps1') runPowerShell(content, job);
        else if (sObj.filetype == 'bat') runBat(content, job);
        else if (sObj.filetype == 'bash') runBash(content, job);
        else finalizeJob(job, { err: 'Unknown script type.' });
    } catch (e) { finalizeJob(job, { err: e }); }
}
function getScriptFromCache(id) {
    var script = db.Get('pluginScriptTask_script_' + id);
    if (script == '' || script == null) return null;
    try {
        script = JSON.parse(script);
    } catch (e) { return null; }
    return script;
}
function cacheScript(sObj) {
    db.Put('pluginScriptTask_script_' + sObj._id, sObj);
}
function clearCache() {
    db.Keys.forEach(function(k) {
        if (k.indexOf('pluginScriptTask_script_') === 0) {
            db.Put(k, null);
            db.Delete(k);
        }
    });
}

module.exports = { consoleaction : consoleaction };

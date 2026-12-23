/** 
* @description MeshCentral ScriptTask
* @author Ryan Blenis
* @copyright 
* @license Apache-2.0
*/

"use strict";

const createRuns = require('./lib/runs');
const migrate = require('./lib/migrate');

module.exports.scripttask = function (parent) {
    var obj = {};
    obj.parent = parent;
    obj.meshServer = parent.parent;
    obj.db = null;
    obj.intervalTimer = null;
    obj.debug = obj.meshServer.debug;
    obj.VIEWS = __dirname + '/views/';
    obj.exports = [
        'onWebUIStartupEnd',
        'installNavigation',
        'trackPluginFrame',
        'fitScriptTaskFrame',
        'setScriptTaskHostChrome',
        'setScriptTaskUrlMarker',
        'setScriptTaskHeading',
        'setScriptTaskSelected',
        'openScriptTask',
        'goPageStart',
        'resizeContent',
        'onDeviceRefreshEnd',
        'pageData',
        'refreshData',
        'malix_triggerOption'
    ];

    // ScriptTask is a fleet tool. Use MeshCentral's shared server-plugin page
    // (view 43), just like the Inventory plugin, instead of creating a private
    // page number that the host router does not know about.
    obj.onWebUIStartupEnd = function() {
        pluginHandler.scripttask.installNavigation();
        try {
            var params = new URLSearchParams(window.location.search);
            var lastPage43 = null;
            try { lastPage43 = window.localStorage.getItem('meshcentral.page43plugin'); } catch (error) { /* Storage can be disabled. */ }
            var otherMarker = function (mine) { return ['endpointsecurity', 'inventoryplugin', 'scripttaskplugin', 'inventorytab', 'inventoryasset'].some(function (name) { return name.indexOf(mine) !== 0 && params.has(name); }); };
            if (params.get('viewmode') === '43' && (params.get('scripttaskplugin') === '1' || (lastPage43 === 'scripttask' && !otherMarker('scripttask')))) {
                pluginHandler.scripttask.openScriptTask();
            }
            // MeshCentral's sign-in redirect keeps viewmode=43 but drops each plugin's
            // own URL parameter. The plugin that was open last reopens itself; the
            // shared plugin page is never left empty.
            if (params.get('viewmode') === '43') window.setTimeout(function () {
                var frame = document.getElementById('p43iframe');
                var current = -1;
                try { current = xxcurrentView; } catch (error) { /* Host page state is best effort. */ }
                if (current === 43 && frame && !frame.getAttribute('src') && typeof go === 'function') go(1);
            }, 2500);
        } catch (e) { }
    };

    obj.installNavigation = function() {
        if (document.getElementById('MainMenuScriptTask') == null) {
            var row = document.querySelector('#MainMenuSpan tr');
            if (row) {
            var cell = document.createElement('td');
            cell.id = 'MainMenuScriptTask';
            cell.className = 'topbar_td style3x';
            cell.tabIndex = 0;
            cell.textContent = 'ScriptTask';
            cell.title = 'Run and schedule scripts across devices';
                cell.onmouseup = function() { return pluginHandler.scripttask.openScriptTask(); };
                cell.onkeypress = function(e) { if (e.key == 'Enter') pluginHandler.scripttask.openScriptTask(); };
                // Menu order: My Devices, Security, Inventory, ScriptTask.
                var anchor = document.getElementById('MainMenuInventory') || document.getElementById('MainMenuEndpointSecurity') || document.getElementById('MainMenuMyDevices');
                row.insertBefore(cell, anchor && anchor.parentNode === row ? anchor.nextSibling : row.querySelector('.topbar_td_end'));
            }
        }

        if (document.getElementById('LeftMenuScriptTask') == null) {
            var devicesItem = document.getElementById('LeftMenuMyDevices');
            if (devicesItem && devicesItem.parentNode) {
                var item = devicesItem.cloneNode(false);
                item.id = 'LeftMenuScriptTask';
                item.title = 'ScriptTask';
                item.className = devicesItem.className.replace(/lbbuttonsel/g, '').replace(/active/g, '');
                item.removeAttribute('data-target');
                item.removeAttribute('onmouseup');
                item.removeAttribute('onkeypress');
                // The classic UI has no icon font.
                item.innerHTML = document.getElementById('theme-stylesheet') ? '<i class="fa-solid fa-terminal me-2"></i>' : '<svg viewBox="0 0 24 24" width="38" height="38" style="margin:18px" fill="#2f7ed8" aria-hidden="true"><path d="m3 5 2-2 9 9-9 9-2-2 7-7zM12 18h9v3h-9z"/></svg>';
                item.onclick = function(e) { if (e) e.preventDefault(); return pluginHandler.scripttask.openScriptTask(); };
                var leftAnchor = document.getElementById('LeftMenuInventory') || document.getElementById('LeftMenuEndpointSecurity') || devicesItem;
                leftAnchor.parentNode.insertBefore(item, leftAnchor.nextSibling);
            }
        }
        pluginHandler.scripttask.trackPluginFrame();
    };

    obj.setScriptTaskUrlMarker = function(enabled) {
        try {
            if (typeof urlargs === 'object' && urlargs != null) {
                if (enabled) urlargs.scripttaskplugin = '1';
                else delete urlargs.scripttaskplugin;
            }
            var url = new URL(window.location.href);
            if (enabled) {
                url.searchParams.set('viewmode', '43');
                url.searchParams.set('scripttaskplugin', '1');
            } else {
                url.searchParams.delete('scripttaskplugin');
            }
            window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
        } catch (e) { }
        if (!enabled) pluginHandler.scripttask.setScriptTaskSelected(false);
    };

    // ScriptTask is shown in MeshCentral's shared plugin page (43). While it is
    // open, the page looks like a top-level page: no "My Server Plugins" header,
    // back button or My Server sub-menu, and a "ScriptTask" heading styled like
    // "My Devices". This is done with a class on <body> and one stylesheet,
    // never by editing MeshCentral's elements, because other plugins on page 43
    // save and restore those.
    obj.setScriptTaskHostChrome = function(enabled) {
        if (!document.body) return;
        if (!document.getElementById('ScriptTaskHostStyle')) {
            var style = document.createElement('style');
            style.id = 'ScriptTaskHostStyle';
            style.textContent = 'body.scripttask-page #p43 > h1:not([id$="Title"]), body.scripttask-page #p43BackButton, body.scripttask-page #ServerSubMenuSpan { display: none !important; }' +
                ' body:not(.scripttask-page) #p43ScriptTaskTitle { display: none !important; }';
            document.head.appendChild(style);
        }
        var page = document.getElementById('p43');
        if (page && !document.getElementById('p43ScriptTaskTitle')) {
            var modern = Boolean(document.getElementById('theme-stylesheet'));
            var title = document.createElement(modern ? 'div' : 'h1');
            title.id = 'p43ScriptTaskTitle';
            if (modern) title.className = 'fs-4 fw-bold';
            title.textContent = 'ScriptTask';
            page.insertBefore(title, document.getElementById('p43iframe'));
        }
        document.body.classList.toggle('scripttask-page', enabled === true);
    };

    obj.setScriptTaskSelected = function(enabled) {
        var top = document.getElementById('MainMenuScriptTask');
        if (top) {
            top.classList.toggle('style3sel', enabled === true);
            if (!enabled) top.classList.remove('fullselect', 'semiselect');
        }
        var left = document.getElementById('LeftMenuScriptTask');
        if (left) {
            left.classList.toggle('active', enabled === true);
            left.classList.toggle('lbbuttonsel', enabled === true);
            if (!enabled) left.classList.remove('lbbuttonsel2');
        }
        if (enabled === true) {
            // MeshCentral marks My Server for page 43, and other plugins may
            // still be marked; only ScriptTask stays selected.
            var clearOthers = function() {
                ['MyDevices', 'MyAccount', 'MyEvents', 'MyFiles', 'MyUsers', 'MyServer', 'Inventory', 'EndpointSecurity'].forEach(function(name) {
                    var m = document.getElementById('MainMenu' + name);
                    if (m) m.classList.remove('fullselect', 'semiselect', 'style3sel');
                    var l = document.getElementById('LeftMenu' + name);
                    if (l) l.classList.remove('lbbuttonsel', 'lbbuttonsel2', 'active');
                });
            };
            clearOthers();
            window.setTimeout(clearOthers, 0);
            window.setTimeout(clearOthers, 500);
        }
    };

    // The heading is part of setScriptTaskHostChrome; kept for callers.
    obj.setScriptTaskHeading = function(enabled) {
        pluginHandler.scripttask.setScriptTaskHostChrome(enabled === true);
    };

    obj.fitScriptTaskFrame = function(enabled) {
        var frame = document.getElementById('p43iframe');
        if (!frame) return;
        if (enabled) {
            if (!frame.hasAttribute('data-scripttask-height')) frame.setAttribute('data-scripttask-height', frame.style.height || '');
            if (!frame.hasAttribute('data-scripttask-max-height')) frame.setAttribute('data-scripttask-max-height', frame.style.maxHeight || '');
            // Room for MeshCentral's footer, which some layouts keep at the bottom of the window.
            var footer = document.getElementById('footer'), room = footer ? footer.getBoundingClientRect().height : 0;
            var height = Math.max(240, Math.floor(window.innerHeight - room - Math.max(0, frame.getBoundingClientRect().top))) + 'px';
            if (frame.style.height !== height) frame.style.height = height;
            if (frame.style.maxHeight !== height) frame.style.maxHeight = height;
            return;
        }
        if (frame.hasAttribute('data-scripttask-height')) {
            frame.style.height = frame.getAttribute('data-scripttask-height');
            frame.style.maxHeight = frame.getAttribute('data-scripttask-max-height');
            frame.removeAttribute('data-scripttask-height');
            frame.removeAttribute('data-scripttask-max-height');
        }
    };

    obj.trackPluginFrame = function() {
        var frame = document.getElementById('p43iframe');
        if (!frame || frame.getAttribute('data-scripttask-watch') === '1') return;
        frame.setAttribute('data-scripttask-watch', '1');
        window.addEventListener('resize', function() {
            var src = frame.getAttribute('src') || '';
            if (src.indexOf('pin=scripttask') >= 0) pluginHandler.scripttask.fitScriptTaskFrame(true);
        });
        try {
            new MutationObserver(function() {
                var src = frame.getAttribute('src') || '';
                if (src.indexOf('pin=scripttask') < 0) {
                    pluginHandler.scripttask.setScriptTaskHostChrome(false);
                    pluginHandler.scripttask.fitScriptTaskFrame(false);
                    pluginHandler.scripttask.setScriptTaskUrlMarker(false);
                    pluginHandler.scripttask.setScriptTaskHeading(false);
                } else {
                    window.setTimeout(function() { pluginHandler.scripttask.fitScriptTaskFrame(true); }, 0);
                }
            }).observe(frame, { attributes: true, attributeFilter: ['src', 'style'] });
        } catch (e) { }
    };

    obj.openScriptTask = function() {
        try { window.localStorage.setItem('meshcentral.page43plugin', 'scripttask'); } catch (error) { /* Storage can be disabled. */ }
        pluginHandler.scripttask.setScriptTaskUrlMarker(true);
        var frame = document.getElementById('p43iframe');
        var src = frame ? (frame.getAttribute('src') || '') : '';
        if (src.indexOf('pin=scripttask') >= 0) go(43);
        else goPlugin('scripttask', 'ScriptTask');
        pluginHandler.scripttask.setScriptTaskUrlMarker(true);
        pluginHandler.scripttask.setScriptTaskHostChrome(true);
        window.setTimeout(function() {
            pluginHandler.scripttask.setScriptTaskHostChrome(true);
            pluginHandler.scripttask.fitScriptTaskFrame(true);
            pluginHandler.scripttask.setScriptTaskHeading(true);
            pluginHandler.scripttask.setScriptTaskSelected(true);
        }, 0);
        // MeshCentral's styles can still be loading, so the page is measured again.
        [600, 1200, 2500, 6000].forEach(function(delay) {
            window.setTimeout(function() { if (document.body && document.body.classList.contains('scripttask-page')) pluginHandler.scripttask.fitScriptTaskFrame(true); }, delay);
        });
        return false;
    };

    obj.goPageStart = function(x) {
        if (x == 43) return;
        pluginHandler.scripttask.setScriptTaskHostChrome(false);
        pluginHandler.scripttask.fitScriptTaskFrame(false);
        pluginHandler.scripttask.setScriptTaskUrlMarker(false);
        pluginHandler.scripttask.setScriptTaskHeading(false);
        pluginHandler.scripttask.setScriptTaskSelected(false);
    };
    
    obj.malix_triggerOption = function(selectElem) {
        selectElem.options.add(new Option("ScriptTask - Run Script", "scripttask_runscript"));
    }
    obj.malix_triggerFields_scripttask_runscript = function() {
        
    }
    // The ScriptTask tab on a device's own page.
    obj.onDeviceRefreshEnd = function(nodeid) {
        pluginHandler.registerPluginTab({ tabId: 'pluginScriptTask', tabTitle: 'ScriptTask' });
        var panel = document.getElementById('pluginScriptTask');
        if (!panel) return;
        var frame = panel.querySelector('iframe.scripttask-device-frame');
        if (!frame) {
            frame = document.createElement('iframe');
            frame.className = 'scripttask-device-frame';
            frame.setAttribute('frameborder', '0');
            frame.style.cssText = 'width:100%;height:calc(100vh - 190px);min-height:560px';
            panel.appendChild(frame);
        }
        if (frame.getAttribute('data-node') === nodeid) return;
        frame.setAttribute('data-node', nodeid);
        frame.src = '/pluginadmin.ashx?pin=scripttask&node=' + encodeURIComponent(nodeid);
    };

    // Hands a message from the server to every open ScriptTask page.
    obj.pageData = function(message) {
        [document.getElementById('p43iframe')].concat(Array.prototype.slice.call(document.querySelectorAll('iframe.scripttask-device-frame'))).forEach(function(frame) {
            try { if (frame && frame.contentWindow && typeof frame.contentWindow.scriptTaskReceive === 'function') frame.contentWindow.scriptTaskReceive(message.event); } catch (e) { }
        });
    };
    obj.refreshData = function(message) { pluginHandler.scripttask.pageData(message); };

    // Can be called to resize the page.
    obj.resizeContent = function() {
        pluginHandler.scripttask.fitScriptTaskFrame(true);
    };

    // ---------- Server ----------
    var runs = createRuns(obj, obj.meshServer), work = Promise.resolve(), lastClean = 0;
    obj.runs = runs;

    // Starting, repeating and closing jobs happens one after the other.
    function inOrder(task) {
        var operation = work.then(task);
        work = operation.catch(function() {});
        return operation;
    }

    obj.server_startup = function() {
        if (typeof parent.registerPermissions == 'function') {
            parent.registerPermissions('scripttask', {
                view: { title: 'View ScriptTask', desc: 'View scripts, results and schedules.', default: 'allowed' },
                run: { title: 'Run scripts', desc: 'Run or schedule scripts on permitted devices.', default: 'allowed' },
                edit: { title: 'Manage scripts', desc: 'Create, edit and delete scripts.', default: 'denied' },
                variables: { title: 'Manage settings and variables', desc: 'Change ScriptTask settings, email and variables.', default: 'denied' }
            });
            if (typeof parent.loadPluginPermissions == 'function') parent.loadPluginPermissions('scripttask');
        }
        // After an upgrade without a restart, the timer of the previous version is still
        // running. It gets no more work, so nothing is started twice.
        var previous = obj.meshServer.pluginHandler.scripttask_db;
        if (previous) ['getPendingJobs', 'getSchedulesDueForJob', 'getDueSchedules', 'getLateJobs'].forEach(function(name) { previous[name] = function() { return Promise.resolve([]); }; });
        obj.meshServer.pluginHandler.scripttask_db = require (__dirname + '/db.js').CreateDB(obj.meshServer);
        obj.db = obj.meshServer.pluginHandler.scripttask_db;
        obj.started = obj.db.ready.then(function() { return migrate(obj.db, Math.floor(Date.now() / 1000)); }).then(function(moved) {
            if (moved && moved.jobs + moved.schedules) console.log('PLUGIN: ScriptTask: Data updated for version 2: ' + moved.jobs + ' results in ' + moved.runs + ' runs, ' + moved.schedules + ' active schedules.');
            obj.intervalTimer = setInterval(obj.queueRun, 60000); // every minute
        });
        obj.started.catch(function(e) { console.log('PLUGIN: ScriptTask: Could not update the data for version 2. No script is started until this is solved.', e); });
    };

    obj.queueRun = function() {
        return inOrder(async function() {
            await runs.tick();
            await dispatchPendingJobs();
            if (Date.now() - lastClean > 86400000) { lastClean = Date.now(); await runs.clean(); }
        }).catch(function(e) { console.log('PLUGIN: ScriptTask: Queue Run Error: ', e); });
    };
    obj.dispatchSoon = function() { inOrder(dispatchPendingJobs).then(obj.updateFrontEnd).catch(function(e) { console.log('PLUGIN: ScriptTask: Could not send jobs.', e); }); };

    async function dispatchPendingJobs() {
        var agents = obj.meshServer.webserver.wsagents, jobs = await obj.db.getPendingJobs(Object.keys(agents)), found = new Map();
        function once(id) { id = String(id); if (!found.has(id)) found.set(id, obj.db.get(id).then(function(rows) { return rows[0] || null; })); return found.get(id); }
        return Promise.all(jobs.map(async function(job) {
            try {
                var script = await once(job.scriptId), run = await once(job.runId), agent = agents[job.node];
                if (!script || script.type != 'script' || !agent) return;
                var replaceVars = {};
                // Every text between two # characters is a candidate; only existing variables are filled in.
                var used = (script.content.match(/#[^#\r\n]{1,160}(?=#)/g) || []).map(function(name) { return name.substring(1); });
                if (used.length) {
                    var order = { 'global': 0, 'script': 1, 'mesh': 2, 'node': 3 };
                    (await obj.db.getVariables({ scriptId: job.scriptId, nodeId: job.node, meshId: agent.dbMeshKey, names: used }, job.domain))
                        .sort(function(a, b) { return order[a.scope] - order[b.scope]; }).forEach(function(v) { replaceVars[v.name] = v.value; });
                    Object.assign(replaceVars, run && run.vals, { 'GBL:meshId': agent.dbMeshKey, 'GBL:nodeId': job.node, 'GBL:runBy': job.runBy || 'unknown' });
                }
                var dispatchTime = Math.floor(Date.now() / 1000);
                agent.send(JSON.stringify({ action: 'plugin', plugin: 'scripttask', pluginaction: 'triggerJob', jobId: job._id, scriptId: job.scriptId,
                    replaceVars: replaceVars, scriptHash: script.contentHash, timeLimit: job.timeLimit || 86400, dispatchTime: dispatchTime }));
                // A job is sent again until the device returns its result. The device starts it only once.
                if (job.dispatchTime == null) await obj.db.update(job._id, { dispatchTime: dispatchTime });
            } catch (e) { console.log('PLUGIN: ScriptTask: Could not send a job.', e); }
        }));
    }

    obj.getDomainId = function(user) {
        if (user == null) return '';
        if (typeof user.domain == 'string') return user.domain;
        if (typeof user._id == 'string') return user._id.split('/')[1] || '';
        return '';
    };

    obj.hasPermission = function(user, permission, context) {
        if (user == null) return Promise.resolve(false);
        if (typeof parent.getAccessPermissions != 'function') return Promise.resolve(true);
        return parent.getAccessPermissions('scripttask', user, context || {}).then(function(check) { return check(permission); });
    };

    obj.updateFrontEnd = function() {
        obj.meshServer.DispatchEvent(['server-allusers'], obj, { nolog: true, action: 'plugin', plugin: 'scripttask', pluginaction: 'refreshData', changed: true });
    };

    // Agents with an older module ignore these messages.
    obj.tellAgent = function(agent, action, jobId) {
        try { if (agent) agent.send(JSON.stringify({ action: 'plugin', plugin: 'scripttask', pluginaction: action, jobId: String(jobId) })); } catch (e) { }
    };

    obj.handleAdminReq = async function(req, res, user) {
        try {
            if (!await obj.hasPermission(user, 'view')) { res.sendStatus(403); return; }
            var domain = obj.getDomainId(user);
            res.setHeader('X-Content-Type-Options', 'nosniff');
            if (req.query.dl != null) {
                var script = await obj.db.one(req.query.dl, 'script', domain);
                if (!script) { res.sendStatus(404); return; }
                var name = String(script.name).replace(/[^\w .()-]/g, '_').replace(/\.(ps1|bat|sh|bash)$/i, '') + { ps1: '.ps1', bat: '.bat', bash: '.sh' }[script.filetype];
                res.setHeader('Content-Disposition', 'attachment; filename="' + name + '"');
                res.setHeader('Content-Type', 'text/plain; charset=utf-8');
                res.send(script.content);
                return;
            }
            if (req.query.report == 'csv') {
                var csv = await runs.csv(user, domain, req.query.run);
                res.setHeader('Content-Type', 'text/csv; charset=utf-8');
                res.setHeader('Content-Disposition', 'attachment; filename="scripttask-results.csv"');
                res.send(csv);
                return;
            }
            res.setHeader('Cache-Control', 'no-store');
            res.render(obj.VIEWS + 'user', { layout: false });
        } catch (e) {
            if (!e.shown) console.log('PLUGIN: ScriptTask: Page request failed.', e);
            res.sendStatus(e.shown ? 404 : 500);
        }
    };

    obj.serveraction = function(command, myparent) {
        if (myparent.user == null) { agentMessage(command, myparent).catch(function(e) { console.log('PLUGIN: ScriptTask: Agent message failed.', e); }); return; }
        var user = myparent.user, request = Object.prototype.hasOwnProperty.call(runs.requests, command.pluginaction) ? runs.requests[command.pluginaction] : null;
        function reply(ok, data) {
            obj.meshServer.DispatchEvent([user._id], obj, { nolog: true, action: 'plugin', plugin: 'scripttask', pluginaction: 'pageData', req: String(command.req || ''), ok: ok, data: data });
        }
        if (!request) { reply(false, 'Unknown ScriptTask action.'); return; }
        return (async function() {
            try {
                await obj.started;
                if (!await obj.hasPermission(user, 'view') || !await obj.hasPermission(user, request[0])) { reply(false, 'You do not have permission for this.'); return; }
                var changes = !['load', 'run', 'output', 'device', 'script', 'version'].includes(command.pluginaction);
                var task = function() { return request[1](command, user, obj.getDomainId(user)); };
                reply(true, await (changes ? inOrder(task) : task()));
                if (changes) obj.updateFrontEnd();
            } catch (e) {
                if (!e.shown) console.log('PLUGIN: ScriptTask: ' + command.pluginaction + ' failed.', e);
                reply(false, e.shown ? e.message : 'The action failed. See the MeshCentral server log.');
            }
        })();
    };

    // Messages from devices. A device can only change its own jobs.
    async function agentMessage(command, agent) {
        await obj.started;
        var node = agent.dbNodeKey, now = Math.floor(Date.now() / 1000);
        if (command.pluginaction == 'getScript') {
            if (!(await obj.db.getPendingJobForNodeScript(node, command.scriptId)).length) return;
            var script = (await obj.db.get(command.scriptId))[0];
            if (script) agent.send(JSON.stringify({ action: 'plugin', plugin: 'scripttask', pluginaction: 'cacheScript', nodeid: node, rights: true, sessionid: true,
                script: { _id: script._id, name: script.name, filetype: script.filetype, content: script.content, contentHash: script.contentHash } }));
            return;
        }
        if (command.pluginaction == 'clearAllPendingJobs') {
            for (const open of await obj.db.getOpenJobs({ node: node })) {
                await obj.db.closeJob(open._id, { completeTime: now, jobState: 'canceled', status: 'canceled', cancelReason: 'Cleared', canceledBy: 'the device console' });
                await runs.settle(open.runId);
            }
            obj.updateFrontEnd();
            return;
        }
        if (command.pluginaction != 'jobStarted' && command.pluginaction != 'jobComplete') return;
        var job = (await obj.db.get(command.jobId))[0], mine = job && job.type == 'job' && job.node == node;
        if (command.pluginaction == 'jobStarted') {
            if (!mine) return;
            // Canceled or deleted while the message was on its way.
            if (job.completeTime != null) { obj.tellAgent(agent, 'stopJob', command.jobId); return; }
            if (job.startTime == null) await obj.db.update(job._id, { startTime: now });
            return;
        }
        if (!mine || String(job.scriptId) != String(command.scriptId) || job.completeTime != null) { obj.tellAgent(agent, 'jobStored', command.jobId); return; }
        var state = ['timeout', 'interrupted', 'stopped'].includes(command.jobState) ? command.jobState : null, ended = now;
        // A result that waited for a connection keeps the time the script ended.
        if (Number.isInteger(command.endTime) && command.endTime < now && command.endTime >= (job.startTime || job.dispatchTime || now)) ended = command.endTime;
        var changes = { completeTime: ended, returnVal: command.retVal == null ? null : String(command.retVal), errorVal: command.errVal == null ? null : String(command.errVal), exitCode: Number.isInteger(command.exitCode) ? command.exitCode : null,
            status: state == 'stopped' ? 'canceled' : state || (command.errVal != null ? 'failed' : 'ok') };
        if (state) changes.jobState = state;
        await obj.db.closeJob(job._id, changes);
        obj.tellAgent(agent, 'jobStored', command.jobId);
        await runs.settle(job.runId);
        obj.updateFrontEnd();
    }

    return obj;
}

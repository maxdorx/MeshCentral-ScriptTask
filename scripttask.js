/** 
* @description MeshCentral ScriptTask
* @author Ryan Blenis
* @copyright 
* @license Apache-2.0
*/

"use strict";

// Seconds a script may run before it is stopped.
const TIME_LIMITS = [900, 1800, 3600, 7200, 28800, 86400];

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
        'getScriptTaskFrame',
        'goPageStart',
        'resizeContent',
        'historyData',
        'variableData',
        'newScriptTree',
        'dashboardData',
        'scriptData',
        'operationResult',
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
            var height = Math.max(240, Math.floor(window.innerHeight - Math.max(0, frame.getBoundingClientRect().top))) + 'px';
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
        return false;
    };

    obj.getScriptTaskFrame = function() {
        var frame = document.getElementById('p43iframe');
        if (frame && String(frame.getAttribute('src') || '').indexOf('pin=scripttask') >= 0) return frame;
        return document.getElementById('pluginIframeScriptTask');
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
    obj.resetQueueTimer = function() {
        clearTimeout(obj.intervalTimer);
        obj.intervalTimer = setInterval(obj.queueRun, 1 * 60 * 1000); // every minute
    };
    
    obj.server_startup = function() {
        if (typeof parent.registerPermissions == 'function') {
            parent.registerPermissions('scripttask', {
                view: { title: 'View ScriptTask', desc: 'View scripts, results and schedules.', default: 'allowed' },
                run: { title: 'Run scripts', desc: 'Run or schedule scripts on permitted devices.', default: 'allowed' },
                edit: { title: 'Manage scripts', desc: 'Create, edit, move and delete scripts and folders.', default: 'denied' },
                variables: { title: 'Manage variables', desc: 'Create, edit and delete ScriptTask variables.', default: 'denied' }
            });
            if (typeof parent.loadPluginPermissions == 'function') parent.loadPluginPermissions('scripttask');
        }
        obj.meshServer.pluginHandler.scripttask_db = require (__dirname + '/db.js').CreateDB(obj.meshServer);
        obj.db = obj.meshServer.pluginHandler.scripttask_db;
        obj.resetQueueTimer();
    };
    
    // may not be needed, saving for later. Can be called to resize iFrame
    obj.resizeContent = function() {
        pluginHandler.scripttask.fitScriptTaskFrame(true);
    };
    
    // Serialize queue changes with dispatch and schedule generation.
    var scheduleWork = Promise.resolve();
    function withScheduleWork(work) {
        var operation = scheduleWork.then(work);
        scheduleWork = operation.catch(function() {});
        return operation;
    }

    obj.queueRun = function() {
        return withScheduleWork(dispatchPendingJobs).then(() => {
            obj.makeJobsFromSchedules();
            obj.cleanHistory();
        }).catch(e => { console.log('PLUGIN: ScriptTask: Queue Run Error: ', e); });
    };

    async function dispatchPendingJobs() {
        var onlineAgents = Object.keys(obj.meshServer.webserver.wsagents);
        await obj.db.expireQueuedJobs(Math.floor(Date.now() / 1000));
        var pending = await Promise.all([obj.db.getPendingJobs(onlineAgents), obj.db.getPausedScheduleIds()]);
        var pausedIds = new Set(pending[1].map(function(schedule) { return String(schedule._id); }));
        var jobs = pending[0].filter(function(job) { return !pausedIds.has(String(job.jobSchedule)); });
        return Promise.all(jobs.map(job => {
            return obj.db.get(job.scriptId)
            .then(async (script) => {
                if (script.length != 1 || script[0].type != 'script') return;
                script = script[0];
                // Every text between two # characters is a candidate; only existing variables are filled in.
                var foundVars = script.content.match(/#[^#\r\n]{1,160}(?=#)/g);
                var replaceVars = {};
                if (foundVars != null && foundVars.length > 0) {
                    var foundVarNames = [];
                    foundVars.forEach(fv => {
                        foundVarNames.push(fv.substring(1));
                    });

                    var limiters = {
                        scriptId: job.scriptId,
                        nodeId: job.node,
                        meshId: obj.meshServer.webserver.wsagents[job.node]['dbMeshKey'],
                        names: foundVarNames
                    };
                    var finvals = await obj.db.getVariables(limiters, job.domain);
                    var ordering = { 'global': 0, 'script': 1, 'mesh': 2, 'node': 3 }
                    finvals.sort((a, b) => {
                        return (ordering[a.scope] - ordering[b.scope])
                          || a.name.localeCompare(b.name);
                    });
                    finvals.forEach(fv => {
                        replaceVars[fv.name] = fv.value;
                    });
                    replaceVars['GBL:meshId'] = obj.meshServer.webserver.wsagents[job.node]['dbMeshKey'];
                    replaceVars['GBL:nodeId'] = job.node;
                    replaceVars['GBL:runBy'] = job.runBy || 'unknown';
                    //console.log('FV IS', finvals);
                    //console.log('RV IS', replaceVars);
                }
                var dispatchTime = Math.floor(new Date() / 1000);
                var jObj = {
                    action: 'plugin',
                    plugin: 'scripttask',
                    pluginaction: 'triggerJob',
                    jobId: job._id,
                    scriptId: job.scriptId,
                    replaceVars: replaceVars,
                    scriptHash: script.contentHash,
                    timeLimit: job.timeLimit || 86400,
                    dispatchTime: dispatchTime
                };
                //obj.debug('ScriptTask', 'Sending job to agent');
                try {
                    obj.meshServer.webserver.wsagents[job.node].send(JSON.stringify(jObj));
                    // A job is sent again until the device returns its result. The device starts it only once.
                    if (job.dispatchTime == null) return obj.db.update(job._id, { dispatchTime: dispatchTime });
                } catch (e) { }
            })
            .catch(e => console.log('PLUGIN: ScriptTask: Could not dispatch job.', e));
        }));
    }
    
    obj.cleanHistory = function() {
        if (Math.round(Math.random() * 100) == 99) {
            //obj.debug('Plugin', 'ScriptTask', 'Running history cleanup');
            obj.db.deleteOldHistory();
        }
    };
    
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

    obj.downloadFile = function(req, res, user) {
        var id = req.query.dl;
        obj.db.getForDomain(id, obj.getDomainId(user))
        .then(found => {
          if (found.length != 1 || found[0].type != 'script') { res.sendStatus(404); return; }
          var file = found[0];
          res.setHeader('Content-disposition', 'attachment; filename="' + String(file.name).replace(/["\r\n]/g, '') + '"');
          res.setHeader('Content-type', 'text/plain');
          res.send(file.content);
        }).catch(function() { res.sendStatus(500); });
    };
    
    obj.updateFrontEnd = function(ids) {
        var targets = (ids && ids.userid) ? [ids.userid] : ['server-users'];
        obj.meshServer.DispatchEvent(targets, obj, {
            nolog: true, action: 'plugin', plugin: 'scripttask', pluginaction: 'refreshData'
        });
    };

    obj.sendUserEvent = function(user, action, data) {
        if (user == null) return;
        var event = Object.assign({ nolog: true, action: 'plugin', plugin: 'scripttask', pluginaction: action }, data || {});
        obj.meshServer.DispatchEvent([user._id], obj, event);
    };

    function deploymentId(schedule) {
        if (schedule.deploymentId) return schedule.deploymentId;
        var days = Array.isArray(schedule.daysOfWeek) ? schedule.daysOfWeek.map(Number).sort() : [];
        var timing = [String(schedule.scriptId), schedule.scheduledBy, schedule.recur, Number(schedule.interval) || 1,
            Number(schedule.startAt), schedule.endAt == null ? null : Number(schedule.endAt), days];
        return 'legacy-' + require('crypto').createHash('sha256').update(JSON.stringify(timing)).digest('hex');
    }

    async function latestScheduleOutcomes(schedules, domain) {
        var outcomes = new Map();
        var legacyIds = [];
        schedules.forEach(function(schedule) {
            if (schedule.lastOutcome) outcomes.set(String(schedule._id), schedule.lastOutcome);
            else if (schedule.lastRun != null) legacyIds.push(schedule._id);
        });
        var jobs = await obj.db.getScheduleJobs(legacyIds, domain, true);
        jobs.forEach(function(job) {
            var id = String(job.jobSchedule);
            if (!outcomes.has(id)) outcomes.set(id, job.errorVal != null ? 'error' : 'reported');
        });
        legacyIds.forEach(function(id) { if (!outcomes.has(String(id))) outcomes.set(String(id), 'reported'); });
        return outcomes;
    }

    async function buildDeployments(schedules, visible, queue, domain) {
        var outcomes = await latestScheduleOutcomes(visible, domain);
        var totals = new Map(), deployments = new Map(), pending = new Map();
        schedules.forEach(function(schedule) {
            var id = deploymentId(schedule);
            totals.set(id, (totals.get(id) || 0) + 1);
        });
        queue.forEach(function(job) {
            if (job.jobSchedule != null) pending.set(String(job.jobSchedule), job);
        });
        visible.forEach(function(schedule) {
            var id = deploymentId(schedule), grouping = deployments.get(id);
            if (!grouping) {
                grouping = { id: id, scriptId: schedule.scriptId, recur: schedule.recur, interval: schedule.interval,
                    startAt: schedule.startAt, endAt: schedule.endAt, daysOfWeek: schedule.daysOfWeek, timeLimit: schedule.timeLimit || 86400,
                    paused: schedule.paused === true, targets: [], errors: 0, reported: 0 };
                deployments.set(id, grouping);
            }
            var key = String(schedule._id), job = pending.get(key), outcome = outcomes.get(key);
            grouping.targets.push({ node: schedule.node, outcome: outcome, lastRun: schedule.lastRun,
                dispatchTime: job && job.dispatchTime, pending: Boolean(job), nextRun: schedule.nextRun });
            if (outcome === 'error') grouping.errors++;
            else if (outcome === 'reported') grouping.reported++;
        });
        return Array.from(deployments.values(), function(grouping) {
            grouping.canManage = grouping.targets.length === totals.get(grouping.id);
            return grouping;
        });
    }

    obj.getDashboardData = function(user, options) {
        var domain = obj.getDomainId(user);
        options = options || {};
        return obj.db.ensureDomainDefaults(domain).then(function() { return Promise.all([
            obj.db.getScriptTree(domain),
            obj.db.getJobHistory(domain, 1000),
            obj.db.getJobSchedules(domain),
            obj.db.getVariables(null, domain),
            obj.hasPermission(user, 'run'),
            obj.hasPermission(user, 'edit'),
            obj.hasPermission(user, 'variables'),
            options.queueData || options.deploymentData ? obj.db.getOpenJobs(domain) : []
        ]); }).then(function(data) {
            return Promise.all([obj.filterVisibleRows(user, data[1]), obj.filterVisibleRows(user, data[2]), obj.filterVisibleRows(user, data[7])]).then(async function(filtered) {
                var queue;
                if (options.queueData) {
                    var paused = new Set(data[2].filter(function(schedule) { return schedule.paused; })
                        .map(function(schedule) { return String(schedule._id); }));
                    queue = filtered[2].map(function(job) { return Object.assign({}, job, { paused: paused.has(String(job.jobSchedule)) }); });
                }
                return {
                    tree: data[0], history: filtered[0], schedules: filtered[1], variables: data[3],
                    permissions: { run: data[4], edit: data[5], variables: data[6] },
                    queue: queue,
                    deployments: options.deploymentData ? await buildDeployments(data[2], filtered[1], filtered[2], domain) : undefined
                };
            });
        });
    };

    obj.filterVisibleRows = function(user, rows) {
        var nodeIds = [];
        rows.forEach(function(row) { if (typeof row.node == 'string' && nodeIds.indexOf(row.node) < 0) nodeIds.push(row.node); });
        if (nodeIds.length == 0) return Promise.resolve([]);
        var domain = obj.meshServer.config.domains[obj.getDomainId(user)];
        return new Promise(function(resolve) {
            var visible = {}, remaining = nodeIds.length;
            nodeIds.forEach(function(nodeId) {
                obj.meshServer.webserver.GetNodeWithRights(domain, user, nodeId, function(node, rights, isVisible) {
                    if (node != null && isVisible === true) visible[nodeId] = true;
                    if (--remaining == 0) resolve(rows.filter(function(row) { return visible[row.node] === true; }));
                });
            });
        });
    };
    
    obj.handleAdminReq = function(req, res, user) {
        var path = require('path');
        obj.hasPermission(user, 'view').then(function(canView) {
            if (!canView) { res.sendStatus(403); return; }
            if (req.query.include == 1) {
                var includeRoot = path.resolve(__dirname, 'includes');
                var includeFile = path.resolve(includeRoot, String(req.query.path || ''));
                if (includeFile !== includeRoot && !includeFile.startsWith(includeRoot + path.sep)) { res.sendStatus(404); return; }
                var ext = path.extname(includeFile).toLowerCase();
                if (ext == '.css') res.contentType('text/css');
                if (ext == '.js') res.contentType('text/javascript');
                res.sendFile(includeFile);
                return;
            }
            if (req.query.dl != null) { obj.downloadFile(req, res, user); return; }
            if (req.query.report == 'csv') {
                var domain = obj.getDomainId(user);
                obj.db.getJobHistory(domain, 5000).then(function(rows) { return obj.filterVisibleRows(user, rows); }).then(function(rows) {
                    if (req.query.scriptId) rows = rows.filter(function(r) { return String(r.scriptId) == String(req.query.scriptId); });
                    function csv(v) {
                        var value = String(v == null ? '' : v);
                        if (/^[=+\-@]/.test(value)) value = "'" + value;
                        return '"' + value.replace(/"/g, '""') + '"';
                    }
                    var output = ['Time,Device ID,Script,Run By,Status,Output,Error,Exit Code'];
                    rows.forEach(function(r) {
                        var status = r.jobState === 'canceled' ? 'Canceled' : r.jobState === 'expired' ? 'Expired' : r.jobState === 'timeout' ? 'Timed out' : r.jobState === 'interrupted' ? 'Interrupted' :
                            r.errorVal != null ? 'Error' : r.returnVal != null ? 'Completed' : r.dispatchTime != null ? 'Running' : 'Queued';
                        var detail = r.cancelReason ? r.cancelReason + (r.canceledBy ? ' by ' + r.canceledBy : '') : r.returnVal;
                        output.push([new Date(((r.completeTime || r.dispatchTime || r.queueTime) || 0) * 1000).toISOString(), r.node, r.scriptName || r.scriptId, r.runBy, status, detail, r.errorVal, r.exitCode].map(csv).join(','));
                    });
                    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
                    res.setHeader('Content-Disposition', 'attachment; filename="scripttask-results.csv"');
                    res.send('\ufeff' + output.join('\r\n'));
                }).catch(function() { res.sendStatus(500); });
                return;
            }
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.render(obj.VIEWS + 'user', { layout: false, scriptTree: '[]' });
        }).catch(function() { res.sendStatus(500); });
    };
    
    obj.historyData = function (message) {
        if (typeof pluginHandler.scripttask.loadHistory == 'function') pluginHandler.scripttask.loadHistory(message);
        if (typeof pluginHandler.scripttask.loadSchedule == 'function') pluginHandler.scripttask.loadSchedule(message);
    };
    
    obj.variableData = function (message) {
        if (typeof pluginHandler.scripttask.loadVariables == 'function') pluginHandler.scripttask.loadVariables(message);
    };

    obj.newScriptTree = function(message) {
        if (typeof pluginHandler.scripttask.loadTree == 'function') pluginHandler.scripttask.loadTree(message);
    };

    obj.dashboardData = function(message) {
        var frame = pluginHandler.scripttask.getScriptTaskFrame();
        if (frame && frame.contentWindow && typeof frame.contentWindow.scriptTaskReceive == 'function') frame.contentWindow.scriptTaskReceive('dashboard', message.event);
    };

    obj.scriptData = function(message) {
        var frame = pluginHandler.scripttask.getScriptTaskFrame();
        if (frame && frame.contentWindow && typeof frame.contentWindow.scriptTaskReceive == 'function') frame.contentWindow.scriptTaskReceive('script', message.event);
    };

    obj.operationResult = function(message) {
        var frame = pluginHandler.scripttask.getScriptTaskFrame();
        if (frame && frame.contentWindow && typeof frame.contentWindow.scriptTaskReceive == 'function') frame.contentWindow.scriptTaskReceive('operation', message.event);
    };

    obj.refreshData = function() {
        var frame = pluginHandler.scripttask.getScriptTaskFrame();
        if (frame && frame.contentWindow && typeof frame.contentWindow.scriptTaskRefresh == 'function') frame.contentWindow.scriptTaskRefresh();
    };
    
    obj.determineNextJobTime = function(s) {
        var nextTime = null;
        var nowTime = Math.floor(new Date() / 1000);
        
        // special case: we've reached the end of our run
        if (s.endAt !== null && s.endAt <= nowTime) {
            return nextTime;
        }

        switch (s.recur) {
            case 'once':
                if (s.nextRun == null) nextTime = s.startAt;
                else nextTime = null;
            break;
            case 'minutes':
                /*var lRun = s.nextRun || nowTime;
                if (lRun == null) lRun = nowTime;
                nextTime = lRun + (s.interval * 60);
                if (s.startAt > nextTime) nextTime = s.startAt;*/
                if (s.nextRun == null) { // hasn't run yet, set to start time
                    nextTime = s.startAt;
                    break;
                }
                nextTime = s.nextRun + (s.interval * 60);
                // this prevents "catch-up" tasks being scheduled if an endpoint is offline for a long period of time
                // e.g. always make sure the next scheduled time is relevant to the scheduled interval, but in the future
                if (nextTime < nowTime) {
                    // initially I was worried about this causing event loop lockups
                    // if there was a long enough time gap. Testing over 50 years of backlog for a 3 min interval
                    // still ran under a fraction of a second. Safe to say this approach is safe! (~8.5 million times)
                    while (nextTime < nowTime) {
                        nextTime = nextTime + (s.interval * 60);
                    }
                }
                if (s.startAt > nextTime) nextTime = s.startAt;
            break;
            case 'hourly':
                if (s.nextRun == null) { // hasn't run yet, set to start time
                    nextTime = s.startAt;
                    break;
                }
                nextTime = s.nextRun + (s.interval * 60 * 60);
                if (nextTime < nowTime) {
                    while (nextTime < nowTime) {
                        nextTime = nextTime + (s.interval * 60 * 60);
                    }
                }
                if (s.startAt > nextTime) nextTime = s.startAt;
            break;
            case 'daily':
                if (s.nextRun == null) { // hasn't run yet, set to start time
                    nextTime = s.startAt;
                    break;
                }
                nextTime = s.nextRun + (s.interval * 60 * 60 * 24);
                if (nextTime < nowTime) {
                    while (nextTime < nowTime) {
                        nextTime = nextTime + (s.interval * 60 * 60 * 24);
                    }
                }
                if (s.startAt > nextTime) nextTime = s.startAt;
            break;
            case 'weekly':
                var tempDate = new Date();
                var nowDate = new Date(tempDate.getFullYear(), tempDate.getMonth(), tempDate.getDate());
                
                if (s.daysOfWeek.length == 0) {
                    nextTime = null;
                    break;
                }
                s.daysOfWeek = s.daysOfWeek.map(el => Number(el));
                var baseTime = s.startAt;
                //console.log('dow is ', s.daysOfWeek);
                var lastDayOfWeek = Math.max(...s.daysOfWeek);
                var startX = 0;
                //console.log('ldow is ', lastDayOfWeek);
                if (s.nextRun != null) {
                    baseTime = s.nextRun;
                    //console.log('basetime 2: ', baseTime);
                    if (nowDate.getDay() == lastDayOfWeek) {
                        baseTime = baseTime + ( s.interval * 604800 ) - (lastDayOfWeek * 86400);
                        //console.log('basetime 3: ', baseTime);
                    }
                    startX = 0;
                } else if (s.startAt < nowTime) {
                    baseTime = Math.floor(nowDate.getTime() / 1000);
                    //console.log('basetime 4: ', baseTime);
                }
                //console.log('startX is: ', startX);
                //var secondsFromMidnight = nowTimeDate.getSeconds() + (nowTimeDate.getMinutes() * 60) + (nowTimeDate.getHours() * 60 * 60);
                //console.log('seconds from midnight: ', secondsFromMidnight);
                //var dBaseTime = new Date(0); dBaseTime.setUTCSeconds(baseTime);
                //var dMidnight = new Date(dBaseTime.getFullYear(), dBaseTime.getMonth(), dBaseTime.getDate());
                //baseTime = Math.floor(dMidnight.getTime() / 1000);
                for (var x = startX; x <= 7; x++){
                    var checkDate = baseTime + (86400 * x);
                    var d = new Date(0); d.setUTCSeconds(checkDate);
                    var dm = new Date(d.getFullYear(), d.getMonth(), d.getDate());
                    
                    // Test candidate weekdays until the next matching date is found.
                    //console.log('if break check :', (s.daysOfWeek.indexOf(d.getDay()) !== -1 && checkDate >= nowTime));
                    //console.log('checkDate vs nowTime: ', (checkDate - nowTime), ' if positive, nowTime is less than checkDate');
                    if (s.nextRun == null && s.daysOfWeek.indexOf(dm.getDay()) !== -1 && dm.getTime() >= nowDate.getTime()) break;
                    if (s.daysOfWeek.indexOf(dm.getDay()) !== -1 && dm.getTime() > nowDate.getTime()) break;
                    //if (s.daysOfWeek.indexOf(d.getDay()) !== -1 && Math.floor(d.getTime() / 1000) >= nowTime) break;
                }
                var sa = new Date(0); sa.setUTCSeconds(s.startAt);
                var sad = new Date(sa.getFullYear(), sa.getMonth(), sa.getDate());
                var diff = (sa.getTime() - sad.getTime()) / 1000;
                nextTime = Math.floor(dm.getTime() / 1000) + diff;
                //console.log('next schedule is ' + d.toLocaleString());
            break;
            default:
                nextTime = null;
            break;
        }
        
        if (s.endAt != null && nextTime > s.endAt) nextTime = null; // if the next time reaches the bound of the endAt time, nullify
        
        return nextTime;
    };

    obj.makeJobsFromSchedules = function(scheduleId) {
        return withScheduleWork(async function() {
            var schedules = await obj.db.getSchedulesDueForJob(scheduleId);
            await Promise.all(schedules.map(async function(s) {
                try {
                    var nextJobTime = obj.determineNextJobTime(s);
                    if (nextJobTime === null) {
                        await obj.db.removeJobSchedule(s._id);
                        return;
                    }
                    var scripts = await obj.db.get(s.scriptId);
                    // Keep at most one incomplete run per schedule while a device is offline.
                    var jobs = await obj.db.getIncompleteJobsForSchedule(s._id);
                    if (jobs.length === 0) {
                        if (!scripts.length || scripts[0].type !== 'script') return;
                        await obj.db.addJob({ scriptId: scripts[0]._id, scriptName: scripts[0].name, node: s.node, runBy: s.scheduledBy, dontQueueUntil: nextJobTime, jobSchedule: s._id, domain: s.domain || '', timeLimit: s.timeLimit || 86400 });
                        await obj.db.update(s._id, { nextRun: nextJobTime });
                    }
                } catch (e) {
                    console.log('PLUGIN: ScriptTask: Error managing job schedules: ', e);
                }
            }));
            if (schedules.length) obj.updateFrontEnd({});
        }).catch(function(e) { console.log('PLUGIN: ScriptTask: Error loading due schedules: ', e); });
    };
    
    obj.cleanName = function(value) {
        value = String(value || '').trim();
        if (value.length == 0 || value.length > 160 || /[\r\n\\/]/.test(value)) throw new Error('Invalid name.');
        return value;
    };

    function readSchedule(value) {
        var timing = value || {};
        var recur = ['once', 'minutes', 'hourly', 'daily', 'weekly'].includes(timing.recur) ? timing.recur : 'once';
        var interval = Math.floor(Number(timing.interval) || 1);
        var startAt = Math.floor(Number(timing.startAt));
        var endAt = timing.endAt == null ? null : Math.floor(Number(timing.endAt));
        if (!Number.isSafeInteger(interval) || interval < 1) throw new Error('Select a valid recurrence interval.');
        if (!Number.isFinite(startAt) || startAt <= 0 || startAt > 8640000000000) throw new Error('Select a valid start date and time.');
        if (endAt != null && (!Number.isFinite(endAt) || endAt <= startAt || endAt > 8640000000000)) throw new Error('The end time must be after the start time.');
        var days = Array.isArray(timing.dayVals) ? timing.dayVals.map(Number).filter(function(day) { return Number.isInteger(day) && day >= 0 && day <= 6; }) : [];
        if (recur === 'weekly' && days.length === 0) throw new Error('Select at least one weekday.');
        return { recur: recur, interval: interval, daysOfWeek: Array.from(new Set(days)), startAt: startAt, endAt: endAt, timeLimit: readTimeLimit(timing.timeLimit) };
    }

    function closeJobs(ids, domain, dispatched, user, reason) {
        if (ids.length === 0) return Promise.resolve({ modifiedCount: 0 });
        return obj.db.cancelJobs(ids, domain, dispatched, {
            completeTime: Math.floor(Date.now() / 1000), jobState: 'canceled', canceledBy: user.name, cancelReason: reason
        });
    }

    async function retryFailedTargets(schedules, domain, myparent, grandparent) {
        var outcomes = await latestScheduleOutcomes(schedules, domain);
        var failed = schedules.filter(function(schedule) { return outcomes.get(String(schedule._id)) === 'error'; });
        var allowed = new Set(await new Promise(function(resolve) {
            obj.authorizedNodes(myparent, grandparent, failed.map(function(schedule) { return schedule.node; }), resolve);
        }));
        var script = (await obj.db.getForDomain(String(schedules[0].scriptId), domain))[0];
        if (!script || script.type !== 'script') throw new Error('Script not found.');
        var jobs = await obj.db.getScheduleJobs(failed.map(function(schedule) { return schedule._id; }), domain, false);
        var bySchedule = new Map();
        jobs.forEach(function(job) {
            var id = String(job.jobSchedule);
            if (!bySchedule.has(id) || job.dispatchTime != null) bySchedule.set(id, job);
        });
        var now = Math.floor(Date.now() / 1000);
        var retries = failed.filter(function(schedule) {
            var job = bySchedule.get(String(schedule._id));
            return allowed.has(schedule.node) && (!job || job.dispatchTime == null);
        });
        await Promise.all(retries.map(function(schedule) {
            var job = bySchedule.get(String(schedule._id));
            if (job) return obj.db.update(job._id, { dontQueueUntil: now });
            return obj.db.addJob({ scriptId: script._id, scriptName: script.name, node: schedule.node,
                runBy: myparent.user.name, domain: domain, jobSchedule: schedule._id, dontQueueUntil: now, timeLimit: schedule.timeLimit || 86400 });
        }));
        return retries.length;
    }

    obj.authorizedNodes = function(myparent, grandparent, requested, callback) {
        requested = Array.isArray(requested) ? requested : [requested];
        requested = requested.filter(function(id, index) { return typeof id == 'string' && requested.indexOf(id) == index; }).slice(0, 10000);
        if (requested.length == 0) { callback([]); return; }
        var remaining = requested.length, allowed = [];
        requested.forEach(function(id) {
            grandparent.GetNodeWithRights(myparent.domain, myparent.user, id, function(node, rights, visible) {
                if (node != null && visible === true && (rights == 0xFFFFFFFF || (((rights & 0x00020000) != 0) && ((rights & 0x00000200) == 0)))) allowed.push(id);
                if (--remaining == 0) callback(allowed);
            });
        });
    };

    // Agents with an older module ignore these messages.
    function tellAgent(agent, action, jobId) {
        try { if (agent) agent.send(JSON.stringify({ action: 'plugin', plugin: 'scripttask', pluginaction: action, jobId: String(jobId) })); } catch (e) { }
    }

    function readTimeLimit(value) {
        return TIME_LIMITS.includes(Number(value)) ? Number(value) : 3600;
    }

    obj.serveraction = function(command, myparent, grandparent) {
        var action = command.pluginaction;

        // Agent-originated messages are intentionally kept separate from browser actions.
        if (myparent.user == null) {
            if (action == 'getScript') {
                obj.db.getPendingJobForNodeScript(myparent.dbNodeKey, command.scriptId).then(function(jobs) {
                    if (jobs.length == 0) return;
                    return obj.db.get(command.scriptId).then(function(scripts) {
                        if (scripts.length != 1) return;
                        myparent.send(JSON.stringify({ action: 'plugin', plugin: 'scripttask', pluginaction: 'cacheScript', nodeid: myparent.dbNodeKey, rights: true, sessionid: true, script: scripts[0] }));
                    });
                }).catch(function(e) { console.log('PLUGIN: ScriptTask: Failed to provide script.', e); });
                return;
            }
            if (action == 'jobStarted') {
                obj.db.get(command.jobId).then(function(jobs) {
                    if (jobs.length != 1 || jobs[0].type != 'job' || jobs[0].node != myparent.dbNodeKey) return;
                    // Canceled or deleted while the message was on its way.
                    if (jobs[0].completeTime != null) { tellAgent(myparent, 'stopJob', command.jobId); return; }
                    if (jobs[0].startTime == null) return obj.db.update(jobs[0]._id, { startTime: Math.floor(Date.now() / 1000) });
                }).catch(function(e) { console.log('PLUGIN: ScriptTask: Failed to record a started job.', e); });
                return;
            }
            if (action == 'jobComplete') {
                obj.db.get(command.jobId).then(function(jobs) {
                    if (jobs.length != 1 || jobs[0].node != myparent.dbNodeKey || String(jobs[0].scriptId) != String(command.scriptId) || jobs[0].completeTime != null) { tellAgent(myparent, 'jobStored', command.jobId); return; }
                    var completeTime = Math.floor(Date.now() / 1000);
                    // A result that waited for a connection keeps the time the script ended.
                    if (Number.isInteger(command.endTime) && command.endTime < completeTime && command.endTime >= (jobs[0].startTime || jobs[0].dispatchTime || completeTime)) completeTime = command.endTime;
                    var changes = { completeTime: completeTime, returnVal: command.retVal, errorVal: command.errVal, exitCode: Number.isInteger(command.exitCode) ? command.exitCode : null };
                    if (jobs[0].dispatchTime == null) changes.dispatchTime = command.dispatchTime;
                    if (['timeout', 'interrupted', 'stopped'].includes(command.jobState)) changes.jobState = command.jobState;
                    return obj.db.completeJob(command.jobId, changes)
                        .then(function(update) {
                            tellAgent(myparent, 'jobStored', command.jobId);
                            if (!update.modifiedCount) return;
                            if (jobs[0].jobSchedule == null) return;
                            return obj.db.update(jobs[0].jobSchedule, { lastRun: completeTime, lastOutcome: command.errVal != null ? 'error' : 'reported' })
                                .then(function() { obj.makeJobsFromSchedules(jobs[0].jobSchedule); });
                        }).then(function() { obj.updateFrontEnd({}); });
                }).catch(function(e) { console.log('PLUGIN: ScriptTask: Failed to complete job.', e); });
                return;
            }
            if (action == 'clearAllPendingJobs') obj.db.deletePendingJobsForNode(myparent.dbNodeKey);
            return;
        }

        var user = myparent.user;
        var domain = obj.getDomainId(user);
        function result(ok, message, extra) {
            obj.sendUserEvent(user, 'operationResult', Object.assign({ ok: ok, message: message || '' }, extra || {}));
            if (ok) obj.updateFrontEnd({ userid: user._id });
        }
        function fail(e) {
            console.log('PLUGIN: ScriptTask: ' + action + ' failed.', e);
            result(false, e && e.message ? e.message : 'The operation failed.');
        }
        function requirePermission(permission, fn) {
            obj.hasPermission(user, permission).then(function(allowed) {
                if (!allowed) { result(false, 'Permission denied.'); return; }
                return fn();
            }).catch(fail);
        }

        if (action == 'loadDashboard') {
            obj.hasPermission(user, 'view').then(function(allowed) {
                if (!allowed) { result(false, 'Permission denied.'); return; }
                return obj.getDashboardData(user, { deploymentData: command.deploymentData === true, queueData: command.queueData === true })
                    .then(function(data) { obj.sendUserEvent(user, 'dashboardData', { data: data }); });
            }).catch(fail);
            return;
        }

        if (action == 'getScriptContent') {
            obj.hasPermission(user, 'view').then(function(allowed) {
                if (!allowed) throw new Error('Permission denied.');
                return obj.db.getForDomain(command.scriptId, domain);
            }).then(function(scripts) {
                if (scripts.length != 1 || scripts[0].type != 'script') throw new Error('Script not found.');
                obj.sendUserEvent(user, 'scriptData', { script: scripts[0] });
            }).catch(fail);
            return;
        }

        if (action == 'runScript' || action == 'addScheduledJob') {
            requirePermission('run', function() {
                var timing = action === 'addScheduledJob' ? readSchedule(command.schedule) : null;
                obj.db.getForDomain(command.scriptId, domain).then(function(scripts) {
                    if (scripts.length != 1 || scripts[0].type != 'script') throw new Error('Script not found.');
                    var script = scripts[0];
                    var requestedNodes = (Array.isArray(command.nodes) ? command.nodes : [command.nodes]).filter(function(id, index, list) { return typeof id == 'string' && list.indexOf(id) == index; });
                    obj.authorizedNodes(myparent, grandparent, requestedNodes, function(nodes) {
                        if (nodes.length == 0) { result(false, 'No selected device allows remote script execution.'); return; }
                        var skipped = requestedNodes.length - nodes.length;
                        var skippedText = skipped > 0 ? ' ' + skipped + ' device' + (skipped == 1 ? ' was' : 's were') + ' skipped because of permissions.' : '';
                        if (action == 'runScript') {
                            var seconds = Number(command.expiresIn);
                            var expiresAt = [3600, 86400, 604800].includes(seconds) ? Math.floor(Date.now() / 1000) + seconds : null;
                            Promise.all(nodes.map(function(nodeId) {
                                return obj.db.addJob({ scriptId: script._id, scriptName: script.name, node: nodeId, runBy: user.name, domain: domain, expiresAt: expiresAt, timeLimit: readTimeLimit(command.timeLimit) });
                            })).then(function() {
                                obj.resetQueueTimer(); obj.queueRun();
                                result(true, 'Queued on ' + nodes.length + ' device' + (nodes.length == 1 ? '.' : 's.') + skippedText, { queued: nodes.length, skipped: skipped });
                            }).catch(fail);
                            return;
                        }
                        var batchId = require('crypto').randomUUID();
                        Promise.all(nodes.map(function(nodeId) {
                            return obj.db.addJobSchedule(Object.assign({ scriptId: script._id, node: nodeId, scheduledBy: user.name,
                                deploymentId: batchId, lastRun: null, nextRun: null, domain: domain }, timing));
                        })).then(function() {
                            obj.makeJobsFromSchedules();
                            result(true, 'Scheduled on ' + nodes.length + ' device' + (nodes.length == 1 ? '.' : 's.') + skippedText, { queued: nodes.length, skipped: skipped });
                        }).catch(fail);
                    });
                }).catch(fail);
            });
            return;
        }

        if (action === 'pauseDeployment' || action === 'resumeDeployment' || action === 'editDeployment' || action === 'retryDeployment') {
            requirePermission('run', async function() {
                var timing = action === 'editDeployment' ? readSchedule(command.schedule) : null;
                var count = await withScheduleWork(async function() {
                    var schedules = (await obj.db.getJobSchedules(domain)).filter(function(schedule) { return deploymentId(schedule) === command.id; });
                    if (!schedules.length) throw new Error('Deployment not found.');
                    if ((await obj.filterVisibleRows(user, schedules)).length !== schedules.length) throw new Error('You need access to all devices in this deployment.');
                    var ids = schedules.map(function(schedule) { return schedule._id; });
                    if (action === 'retryDeployment') {
                        var now = Math.floor(Date.now() / 1000);
                        var active = schedules.filter(function(schedule) { return !schedule.paused && (schedule.endAt == null || schedule.endAt >= now); });
                        return active.length ? retryFailedTargets(active, domain, myparent, grandparent) : 0;
                    }
                    var changes = { deploymentId: command.id };
                    if (timing) {
                        var waiting = (await obj.db.getScheduleJobs(ids, domain, false)).filter(function(job) { return job.dispatchTime == null; });
                        await closeJobs(waiting.map(function(job) { return job._id; }), domain, false, user, 'Schedule changed');
                        Object.assign(changes, timing, { nextRun: null });
                    } else {
                        changes.paused = action === 'pauseDeployment';
                    }
                    return (await obj.db.updateJobSchedules(ids, domain, changes)).modifiedCount;
                });
                if (action === 'retryDeployment') {
                    if (count) obj.queueRun();
                    result(count > 0, count ? 'Queued retries on ' + count + (count === 1 ? ' device.' : ' devices.') : 'No failed devices are available to retry.');
                    return;
                }
                if (action !== 'pauseDeployment') obj.makeJobsFromSchedules().then(function() { obj.queueRun(); });
                result(true, { pauseDeployment: 'Deployment paused.', resumeDeployment: 'Deployment resumed.', editDeployment: 'Deployment schedule updated.' }[action]);
            });
            return;
        }

        if (action === 'cancelQueuedJobs') {
            requirePermission('run', async function() {
                var ids = command.ids;
                if (!Array.isArray(ids) || ids.length === 0 || ids.some(function(id) { return typeof id !== 'string' || !id; })) {
                    throw new Error('Select at least one valid job.');
                }
                var requested = Array.from(new Set(ids));
                var dispatched = command.dispatched === true;
                var update = await withScheduleWork(async function() {
                    var jobs = await obj.db.getOpenJobs(domain, requested);
                    var visible = await obj.filterVisibleRows(user, jobs);
                    var selected = visible.map(function(job) { return job._id; });
                    return closeJobs(selected, domain, dispatched, user, dispatched ? 'Stopped' : 'Canceled in queue').then(function(update) {
                        if (dispatched) visible.forEach(function(job) { if (job.dispatchTime != null) tellAgent(obj.meshServer.webserver.wsagents[job.node], 'stopJob', job._id); });
                        return update;
                    });
                });
                var count = update.modifiedCount, skipped = requested.length - count;
                if (!count) { result(false, 'The selected jobs are no longer available for this action.'); return; }
                var message = (dispatched ? 'Stopped ' : 'Canceled ') + count + (count === 1 ? ' job.' : ' jobs.');
                if (skipped) message += ' ' + skipped + (skipped === 1 ? ' job was' : ' jobs were') + ' unavailable.';
                result(true, message);
            });
            return;
        }

        if (action == 'deleteSchedule' || action == 'deleteSchedules') {
            requirePermission('run', async function() {
                var requested = action == 'deleteSchedule' ? [command.id] : command.ids;
                if (!Array.isArray(requested) || requested.length === 0 || requested.some(function(id) { return typeof id !== 'string' || !id; })) {
                    throw new Error('Select at least one valid schedule.');
                }
                var ids = Array.from(new Set(requested));
                var deleted = await withScheduleWork(async function() {
                    var schedules = await obj.db.getJobSchedulesByIds(ids, domain);
                    var visible = await obj.filterVisibleRows(user, schedules);
                    var scheduleIds = visible.map(function(schedule) { return schedule._id; });
                    if (!scheduleIds.length) return 0;
                    await obj.db.deletePendingJobsForSchedules(scheduleIds);
                    var removal = await obj.db.deleteJobSchedules(scheduleIds, domain);
                    return removal.deletedCount;
                });
                if (!deleted) { result(false, ids.length === 1 ? 'Schedule not found.' : 'No selected schedules were available to delete.'); return; }
                var skipped = ids.length - deleted;
                var message = deleted === 1 ? '1 schedule deleted.' : deleted + ' schedules deleted.';
                if (skipped) message += ' ' + skipped + (skipped === 1 ? ' schedule was' : ' schedules were') + ' unavailable.';
                result(true, message);
            });
            return;
        }

        if (action == 'addScript' || action == 'new' || action == 'newFolder' || action == 'rename' || action == 'move' || action == 'editScript' || action == 'delete') {
            requirePermission('edit', function() {
                if (action == 'addScript') {
                    var uploadName = obj.cleanName(command.name);
                    var uploadType = String(command.filetype || '').toLowerCase();
                    if (['ps1', 'bat', 'bash'].indexOf(uploadType) < 0) { result(false, 'Only PowerShell, BAT and Bash scripts are supported.'); return; }
                    if (String(command.content || '').length > 2097152) { result(false, 'Script is larger than 2 MB.'); return; }
                    obj.db.addScript(uploadName, String(command.content || ''), String(command.path || 'Shared'), uploadType, domain).then(function() { result(true, 'Script uploaded.'); }).catch(fail);
                    return;
                }
                if (action == 'new' || action == 'newFolder') {
                    var newName = obj.cleanName(command.name);
                    var getParent = command.parent_id ? obj.db.getForDomain(command.parent_id, domain) : Promise.resolve([]);
                    getParent.then(function(found) {
                        var parentPath = (found.length && found[0].type == 'folder') ? found[0].path : 'Shared';
                        if (action == 'newFolder') return obj.db.addFolder(newName, parentPath + '/' + newName, domain);
                        var filetype = String(command.filetype || '').toLowerCase();
                        if (['ps1', 'bat', 'bash'].indexOf(filetype) < 0) throw new Error('Unsupported script type.');
                        return obj.db.addScript(newName, '', parentPath, filetype, domain);
                    }).then(function() { result(true, action == 'newFolder' ? 'Folder created.' : 'Script created.'); }).catch(fail);
                    return;
                }
                obj.db.getForDomain(command.id || command.scriptId, domain).then(function(found) {
                    if (found.length != 1) throw new Error('Item not found.');
                    var item = found[0];
                    if (action == 'rename') {
                        var renamed = obj.cleanName(command.name);
                        var changes = [];
                        if (item.type == 'folder') {
                            if (item.path == 'Shared') throw new Error('The Shared root cannot be renamed.');
                            var oldPath = item.path, newPath = oldPath.substring(0, oldPath.length - item.name.length) + renamed;
                            changes.push(obj.db.update(item._id, { name: renamed, path: newPath }));
                            changes.push(obj.db.getByPath(oldPath, domain).then(function(children) { return Promise.all(children.map(function(child) { return obj.db.update(child._id, { path: newPath }); })); }));
                        } else {
                            changes.push(obj.db.update(item._id, { name: renamed }));
                            changes.push(obj.db.updateScriptJobName(item._id, renamed));
                        }
                        return Promise.all(changes).then(function() { result(true, 'Renamed.'); });
                    }
                    if (action == 'editScript') {
                        if (item.type != 'script') throw new Error('Script not found.');
                        var editName = obj.cleanName(command.scriptName);
                        var content = String(command.scriptContent || '');
                        if (content.length > 2097152) throw new Error('Script is larger than 2 MB.');
                        return obj.db.update(item._id, { type: 'script', name: editName, filetype: item.filetype, content: content }).then(function() { return obj.db.updateScriptJobName(item._id, editName); }).then(function() { result(true, 'Script saved.'); });
                    }
                    if (action == 'delete') {
                        if (item.type != 'script' && item.type != 'folder') throw new Error('Item cannot be deleted here.');
                        if (item.type == 'folder' && item.path == 'Shared') throw new Error('The Shared root cannot be deleted.');
                        var prep = Promise.resolve();
                        if (item.type == 'folder') prep = obj.db.deleteByPath(item.path, domain);
                        if (item.type == 'script') prep = Promise.all([obj.db.deleteSchedulesForScript(item._id, domain), obj.db.deletePendingJobsForScript(item._id, domain)]);
                        if (item.type == 'jobSchedule') prep = obj.db.deletePendingJobsForSchedule(item._id);
                        return prep.then(function() { return obj.db.delete(item._id); }).then(function() { result(true, 'Deleted.'); });
                    }
                    if (action == 'move') {
                        return obj.db.getForDomain(command.to, domain).then(function(targets) {
                            if (targets.length != 1 || targets[0].type != 'folder') throw new Error('Target folder not found.');
                            if (item.type == 'folder') throw new Error('Folder moves are not supported in this release.');
                            return obj.db.update(item._id, { path: targets[0].path });
                        }).then(function() { result(true, 'Script moved.'); });
                    }
                }).catch(fail);
            });
            return;
        }

        if (action == 'newVar' || action == 'editVar' || action == 'deleteVar') {
            requirePermission('variables', function() {
                var validScopes = ['global', 'script', 'mesh', 'node'];
                if (action == 'newVar') {
                    var varName = obj.cleanName(command.name);
                    if (validScopes.indexOf(command.scope) < 0) { result(false, 'Invalid variable scope.'); return; }
                    obj.db.addVariable(varName, command.scope, command.scopeTarget || null, String(command.value || ''), domain).then(function() { result(true, 'Variable created.'); }).catch(fail);
                    return;
                }
                obj.db.getForDomain(command.id, domain).then(function(found) {
                    if (found.length != 1 || found[0].type != 'variable') throw new Error('Variable not found.');
                    if (action == 'deleteVar') return obj.db.delete(found[0]._id);
                    var varName = obj.cleanName(command.name);
                    if (validScopes.indexOf(command.scope) < 0) throw new Error('Invalid variable scope.');
                    return obj.db.update(found[0]._id, { name: varName, scope: command.scope, scopeTarget: command.scopeTarget || null, value: String(command.value || '') });
                }).then(function() { result(true, action == 'deleteVar' ? 'Variable deleted.' : 'Variable saved.'); }).catch(fail);
            });
            return;
        }

        result(false, 'Unknown ScriptTask action.');
    };
    
    return obj;
}

/** 
* @description MeshCentral-ScriptTask database module
* @author Ryan Blenis
* @copyright Ryan Blenis 2019
* @license Apache-2.0
*/

"use strict";
var Datastore = null;
var formatId = null;

module.exports.CreateDB = function(meshserver) {
    var obj = {}, setReady;
    // Resolved when the database can be used.
    obj.ready = new Promise(function(resolve) { setReady = resolve; });
    var NEMongo = require(__dirname + '/nemongo.js');
    module.paths.push(require('path').join(meshserver.parentpath, 'node_modules')); // we need to push the node_modules folder for nedb
    obj.dbVersion = 1;
    
    obj.initFunctions = function () {
        obj.domainFilter = function(domain) {
            if (domain == null) domain = '';
            if (domain === '') return { $or: [ { domain: '' }, { domain: { $exists: false } } ] };
            return { domain: domain };
        };

        obj.withDomain = function(query, domain) {
            return { $and: [ query, obj.domainFilter(domain) ] };
        };

        obj.updateDBVersion = function(new_version) {
          return obj.scriptFile.updateOne({type: "db_version"}, { $set: {version: new_version} }, {upsert: true});
        };
        
        obj.getDBVersion = function() {
            return obj.scriptFile.find({ type: 'db_version' }).toArray().then(function(found) { return found.length ? found[0].version : 1; });
        };

        obj.hash = function(content) { return require('crypto').createHash('sha384').update(content).digest('hex'); };
        obj.one = function(id, type, domain) {
            try { id = formatId(String(id)); } catch (e) { return Promise.resolve(null); }
            return obj.scriptFile.find(obj.withDomain({ _id: id, type: type }, domain)).toArray().then(function(found) { return found[0] || null; });
        };
        obj.all = function(type, domain, fields) {
            var query = obj.scriptFile.find(obj.withDomain({ type: type }, domain));
            return (fields ? query.project(fields) : query).toArray();
        };
        obj.add = function(record) { return obj.scriptFile.insertOne(record).then(function(added) { return added.insertedId; }); };
        obj.update = function(id, args) {
            return obj.scriptFile.updateOne({ _id: formatId(id) }, { $set: args }).then(function(update) { noteState(id, args); return update; });
        };
        obj.delete = function(id) { return obj.scriptFile.deleteOne({ _id: formatId(id) }); };
        obj.get = function(id) {
            if (id == null || id == 'null') return Promise.resolve([]);
            try { id = formatId(id); } catch (e) { return Promise.resolve([]); }
            return obj.scriptFile.find({ _id: id }).toArray();
        };
        // Versions and runs refer to scripts by the text of the script's id.
        obj.getVersions = function(scriptId, domain) {
            return obj.scriptFile.find(obj.withDomain({ type: 'scriptVersion', scriptId: String(scriptId) }, domain)).sort({ n: -1 }).project({ n: 1, at: 1, by: 1, note: 1 }).toArray();
        };
        obj.deleteScript = async function(script, domain) {
            var id = String(script._id);
            await obj.scriptFile.deleteMany(obj.withDomain({ type: { $in: ['schedule', 'scriptVersion'] }, scriptId: id }, domain));
            return obj.delete(script._id);
        };
        obj.renameScript = async function(script, name) {
            await obj.scriptFile.updateMany({ type: 'job', scriptId: script._id }, { $set: { scriptName: name } });
            return obj.scriptFile.updateMany({ type: 'run', scriptId: String(script._id) }, { $set: { scriptName: name } });
        };
        obj.getRuns = function(domain, limit) {
            return obj.scriptFile.find(obj.withDomain({ type: 'run' }, domain)).sort({ at: -1 }).limit(limit).project({ vals: 0, skipped: 0, succeeded: 0 }).toArray();
        };
        // Device and status of every job, kept in memory: the page shows the counts of
        // hundreds of runs, and reading all their jobs each time would be slow. It is
        // read again after 10 minutes, for servers that share one database.
        var states = null, loading = null, loadedAt = 0;
        // Devices without a record of their own: skipped ones, and successful ones of runs
        // that save only failures. The run has their ids, so a frequent schedule stays small.
        function keepText(to, value) { if (!to.texts.has(value)) to.texts.set(value, value); return to.texts.get(value); }
        function addLists(to, run) {
            var id = String(run._id), lists = to.lists.get(id) || {};
            ['skipped', 'succeeded'].forEach(function(key) { if (run[key]) lists[key] = run[key].map(function(node) { return keepText(to, node); }); });
            if (lists.skipped || lists.succeeded) to.lists.set(id, lists);
        }
        obj.setRunList = function(runId, key, nodes) {
            var args = {}; args[key] = nodes;
            return obj.scriptFile.updateOne({ _id: formatId(runId) }, { $set: args }).then(function() { change(function(all) { addLists(all, Object.assign({ _id: runId }, args)); }); });
        };
        obj.removeJobs = function(ids) {
            return obj.scriptFile.deleteMany({ type: 'job', _id: { $in: ids } }).then(function() {
                change(function(all) { ids.forEach(function(id) { var entry = all.jobs.get(String(id)); if (entry) { all.jobs.delete(entry.id); all.runs.get(entry.runId).delete(entry.id); } }); });
            });
        };
        function addState(to, job) {
            if (job.replaced === true || job.runId == null) return;
            var entry = { id: String(job._id), runId: String(job.runId), node: keepText(to, job.node), status: job.status || null, dispatchTime: job.dispatchTime || null };
            to.jobs.set(entry.id, entry);
            if (!to.runs.has(entry.runId)) to.runs.set(entry.runId, new Map());
            to.runs.get(entry.runId).set(entry.id, entry);
        }
        // Repeats a change in memory, also when the list is being read at that moment.
        function change(work) { if (loading) loading.then(function() { if (states) work(states); }, function() {}); else if (states) work(states); }
        function noteState(id, args) {
            if (args.status === undefined && args.dispatchTime === undefined && args.replaced === undefined) return;
            change(function(all) {
                var entry = all.jobs.get(String(id));
                if (!entry) return;
                if (args.status !== undefined) entry.status = args.status;
                if (args.dispatchTime !== undefined) entry.dispatchTime = args.dispatchTime;
                if (args.replaced === true) { all.jobs.delete(entry.id); all.runs.get(entry.runId).delete(entry.id); }
            });
        }
        obj.getRunStates = async function(runIds) {
            if (!loading && (!states || Date.now() - loadedAt > 600000)) {
                loading = obj.scriptFile.find({ type: 'job' }).project({ runId: 1, node: 1, status: 1, dispatchTime: 1, replaced: 1 }).toArray().then(async function(jobs) {
                    var fresh = { jobs: new Map(), runs: new Map(), lists: new Map(), texts: new Map() };
                    jobs.forEach(function(job) { addState(fresh, job); });
                    (await obj.scriptFile.find({ type: 'run' }).project({ skipped: 1, succeeded: 1 }).toArray()).forEach(function(run) { addLists(fresh, run); });
                    states = fresh; loadedAt = Date.now(); loading = null;
                }, function(e) { loading = null; throw e; });
            }
            if (loading) await loading;
            var found = [], all = states;
            runIds.forEach(function(id) {
                id = String(id);
                var run = all.runs.get(id), lists = all.lists.get(id) || {};
                if (run) run.forEach(function(entry) { found.push(entry); });
                (lists.skipped || []).forEach(function(node) { found.push({ runId: id, node: node, status: 'skipped' }); });
                (lists.succeeded || []).forEach(function(node) { found.push({ runId: id, node: node, status: 'ok' }); });
            });
            return found;
        };
        obj.getRunJobs = function(runId) { return obj.scriptFile.find({ type: 'job', runId: String(runId), replaced: { $ne: true } }).toArray(); };
        obj.getOpenJobs = function(query) {
            return obj.scriptFile.find(Object.assign({ type: 'job', completeTime: null }, query)).project({ runId: 1, node: 1, scheduleId: 1, dispatchTime: 1, startTime: 1, scriptId: 1, domain: 1 }).toArray();
        };
        obj.getNodeJobs = function(nodeId, domain) {
            return obj.scriptFile.find(obj.withDomain({ type: 'job', node: nodeId }, domain)).sort({ queueTime: -1 }).limit(200).toArray();
        };
        obj.addJobs = function(jobs) {
            if (!jobs.length) return Promise.resolve();
            var list = jobs.map(function(job) {
                return Object.assign({ type: 'job', dispatchTime: null, startTime: null, completeTime: null, returnVal: null, errorVal: null, exitCode: null, status: null }, job);
            });
            // Both databases put the new id on each record.
            return obj.scriptFile.insertMany(list).then(function() { change(function(all) { list.forEach(function(job) { addState(all, job); }); }); });
        };
        // Jobs that may be sent now. A job is repeated until its device returns a result.
        obj.getPendingJobs = function(nodes) {
            return obj.scriptFile.find({ type: 'job', node: { $in: nodes }, completeTime: null, $or: [{ dontQueueUntil: null }, { dontQueueUntil: { $lte: Math.floor(Date.now() / 1000) } }] }).toArray();
        };
        obj.getPendingJobForNodeScript = function(nodeId, scriptId) {
            return obj.scriptFile.find({ type: 'job', node: nodeId, scriptId: formatId(scriptId), completeTime: null }).limit(1).toArray();
        };
        obj.closeJob = function(id, changes) {
            return obj.scriptFile.updateOne({ _id: formatId(id), type: 'job', completeTime: null }, { $set: changes }).then(function(update) { if (update.modifiedCount) noteState(id, changes); return update; });
        };
        // Devices that did not come online in time, and devices that never reported back.
        obj.getLateJobs = function(now) {
            return obj.scriptFile.find({ type: 'job', completeTime: null, $or: [{ dispatchTime: null, expiresAt: { $gt: 0, $lte: now } }, { dispatchTime: { $gt: 0, $lte: now - 8 * 86400 } }] })
                .project({ runId: 1, dispatchTime: 1 }).toArray();
        };
        // The first caller that finds the run without open jobs gets true.
        obj.finishRun = async function(runId, now) {
            if ((await obj.scriptFile.find({ type: 'job', runId: String(runId), completeTime: null }).limit(1).toArray()).length) return false;
            var update = await obj.scriptFile.updateOne({ _id: formatId(runId), type: 'run', finishedAt: null }, { $set: { finishedAt: now } });
            return update.modifiedCount === 1;
        };
        obj.getDueSchedules = function(now) {
            return obj.scriptFile.find({ type: 'schedule', paused: { $ne: true }, nextRun: { $gt: 0, $lte: now } }).toArray();
        };
        obj.getSettings = function(domain) { return obj.all('settings', domain).then(function(found) { return found[0] || {}; }); };
        obj.saveSettings = async function(domain, values) {
            var found = (await obj.all('settings', domain))[0];
            return found ? obj.update(found._id, values) : obj.add(Object.assign({ type: 'settings', domain: domain || '' }, values));
        };
        // Deletes finished runs with all their results. The scripts remember when they last ran.
        obj.deleteRuns = async function(query, domain) {
            var runs = await obj.scriptFile.find(obj.withDomain(Object.assign({ type: 'run', finishedAt: { $gt: 0 } }, query), domain)).project({ scriptId: 1, at: 1 }).toArray(), last = new Map();
            runs.forEach(function(run) { last.set(run.scriptId, Math.max(run.at || 0, last.get(run.scriptId) || 0)); });
            for (var entry of last) {
                var script = await obj.one(entry[0], 'script', domain);
                if (script && !(script.lastRun >= entry[1])) await obj.update(script._id, { lastRun: entry[1] });
            }
            for (var i = 0; i < runs.length; i += 200) {
                var part = runs.slice(i, i + 200).map(function(run) { return run._id; });
                await obj.scriptFile.deleteMany({ type: 'job', runId: { $in: part.map(String) } });
                await obj.scriptFile.deleteMany({ type: 'run', _id: { $in: part } });
            }
            if (runs.length) loadedAt = 0;
            return runs.length;
        };
        obj.toId = function(id) { return formatId(id); };
        obj.idList = function(ids) {
            return ids.map(function(id) { try { return formatId(String(id)); } catch (e) { return null; } }).filter(function(id) { return id != null; });
        };
        obj.getVariables = function(limiters, domain) {
            return obj.scriptFile.find(obj.withDomain({ type: 'variable', name: { $in: limiters.names }, $or: [
                { scope: 'global' },
                { scope: 'script', scopeTarget: { $in: [limiters.scriptId, String(limiters.scriptId)] } },
                { scope: 'mesh', scopeTarget: limiters.meshId },
                { scope: 'node', scopeTarget: limiters.nodeId }
            ] }, domain)).toArray();
        };
        setReady();
    };
    
    if (meshserver.args.mongodb) { // use MongDB
      require('mongodb').MongoClient.connect(meshserver.args.mongodb, { useNewUrlParser: true, useUnifiedTopology: true }, function (err, client) {
          if (err != null) { console.log("Unable to connect to database: " + err); process.exit(); return; }
          
          var dbname = 'meshcentral';
          if (meshserver.args.mongodbname) { dbname = meshserver.args.mongodbname; }
          const db = client.db(dbname);
          
          obj.scriptFile = db.collection('plugin_scripttask');
          obj.scriptFile.indexes(function (err, indexes) {
              // Check if we need to reset indexes
              var indexesByName = {}, indexCount = 0;
              for (var i in indexes) { indexesByName[indexes[i].name] = indexes[i]; indexCount++; }
              if ((indexCount != 8) || (indexesByName['JobRunID1'] == null) || (indexesByName['ScriptName1'] == null) || (indexesByName['ScriptPath1'] == null) || (indexesByName['JobTime1'] == null) || (indexesByName['JobNode1'] == null) || (indexesByName['JobScriptID1'] == null) || (indexesByName['Domain1'] == null)) {
                  // Reset all indexes
                  console.log('Resetting plugin (ScriptTask) indexes...');
                  obj.scriptFile.dropIndexes(function (err) {
                      obj.scriptFile.createIndex({ name: 1 }, { name: 'ScriptName1' });
                      obj.scriptFile.createIndex({ path: 1 }, { name: 'ScriptPath1' });
                      obj.scriptFile.createIndex({ queueTime: 1 }, { name: 'JobTime1' });
                      obj.scriptFile.createIndex({ node: 1 }, { name: 'JobNode1' });
                      obj.scriptFile.createIndex({ scriptId: 1 }, { name: 'JobScriptID1' });
                      obj.scriptFile.createIndex({ runId: 1 }, { name: 'JobRunID1' });
                      obj.scriptFile.createIndex({ domain: 1 }, { name: 'Domain1' });
                  }); 
              }
          });
          
          
          var ObjectId = require('mongodb').ObjectId || require('mongodb').ObjectID;
          formatId = function(id) { return id instanceof ObjectId ? id : new ObjectId(id); };
          obj.initFunctions();
    });  
    } else { // use NeDb
        try { Datastore = require('@seald-io/nedb'); } catch (ex) { } // This is the NeDB with Node 23 support.
        if (Datastore == null) {
            try { Datastore = require('@yetzt/nedb'); } catch (ex) { } // This is the NeDB with fixed security dependencies.
            if (Datastore == null) { Datastore = require('nedb'); } // So not to break any existing installations, if the old NeDB is present, use it.
        }
        if (obj.scriptFilex == null) {
            obj.scriptFilex = new Datastore({ filename: meshserver.getConfigFilePath('plugin-scripttask.db'), autoload: true });
            obj.scriptFilex.setAutocompactionInterval(40000);
            obj.scriptFilex.ensureIndex({ fieldName: 'name' });
            obj.scriptFilex.ensureIndex({ fieldName: 'path' });
            obj.scriptFilex.ensureIndex({ fieldName: 'queueTime' });
            obj.scriptFilex.ensureIndex({ fieldName: 'node' });
            obj.scriptFilex.ensureIndex({ fieldName: 'scriptId' });
            obj.scriptFilex.ensureIndex({ fieldName: 'domain' });
            obj.scriptFilex.ensureIndex({ fieldName: 'runId' });
        }
        obj.scriptFile = new NEMongo(obj.scriptFilex);
        formatId = function(id) { return id; };
        obj.initFunctions();
    }
    
    return obj;
}

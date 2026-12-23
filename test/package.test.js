'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

test('manifest matches the MeshCentral server-plugin format', () => {
    const config = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
    assert.equal(config.shortName, 'scripttask');
    assert.equal(config.version, require('../package.json').version);
    assert.equal(config.hasAdminPanel, true);
    for (const key of ['homepage', 'changelogUrl', 'configUrl', 'downloadUrl', 'versionHistoryUrl']) assert.match(config[key], /ryanblenis\/MeshCentral-ScriptTask/, key);
});

test('top-level navigation uses MeshCentral shared plugin page', () => {
    const source = fs.readFileSync(path.join(root, 'scripttask.js'), 'utf8');
    assert.match(source, /goPlugin\('scripttask', 'ScriptTask'\)/);
    assert.match(source, /document\.getElementById\('p43iframe'\)/);
    assert.doesNotMatch(source, /var pageId = 70/);
    assert.doesNotMatch(source, /req\.query\.user != 1/);
});

test('top-level navigation opens and reuses MeshCentral view 43', () => {
    const previous = {
        document: global.document, window: global.window, go: global.go,
        goPlugin: global.goPlugin, urlargs: global.urlargs, pluginHandler: global.pluginHandler
    };
    let source = '';
    let pluginLoads = 0;
    let pageLoads = 0;
    const frame = { getAttribute(name) { return name === 'src' ? source : ''; } };
    try {
        global.document = { title: 'MeshCentral', body: null, getElementById(id) { return id === 'p43iframe' ? frame : null; } };
        global.window = {
            location: { href: 'https://mesh.example/?viewmode=1' },
            history: { replaceState() {} },
            setTimeout(callback) { callback(); }
        };
        global.urlargs = {};
        global.go = function (page) { if (page === 43) pageLoads++; };
        global.goPlugin = function (name, title) {
            assert.equal(name, 'scripttask');
            assert.equal(title, 'ScriptTask');
            pluginLoads++;
        };
        const handler = { parent: { debug() {} } };
        const plugin = require('../scripttask').scripttask(handler);
        handler.scripttask = plugin;
        global.pluginHandler = handler;
        plugin.setScriptTaskUrlMarker = function () {};
        plugin.setScriptTaskHostChrome = function () {};
        plugin.fitScriptTaskFrame = function () {};
        plugin.setScriptTaskHeading = function () {};
        plugin.setScriptTaskSelected = function () {};
        plugin.openScriptTask();
        assert.equal(pluginLoads, 1);
        source = '/pluginadmin.ashx?pin=scripttask';
        plugin.openScriptTask();
        assert.equal(pageLoads, 1);
        assert.equal(pluginLoads, 1);
    } finally {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete global[key]; else global[key] = value;
        }
    }
});

test('server plugin page renders without the legacy user query parameter', async () => {
    const handler = { parent: { debug() {} } };
    const plugin = require('../scripttask').scripttask(handler);
    let rendered = null;
    const response = {
        setHeader() {},
        sendStatus(code) { throw new Error(`unexpected status ${code}`); },
        render(view, data) { rendered = { view, data }; }
    };
    plugin.handleAdminReq({ query: {} }, response, { _id: 'user//admin', domain: '' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(rendered);
    assert.match(rendered.view.replace(/\\/g, '/'), /views\/user$/);
    assert.equal(rendered.data.layout, false);
});

const template = () => fs.readFileSync(path.join(root, 'views', 'user.handlebars'), 'utf8');

test('page script parses and has no Handlebars expressions', () => {
    const script = [...template().matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1);
    assert.doesNotThrow(() => new Function(script[1]));
    assert.doesNotMatch(template(), /\{\{/);
});

test('page follows the active MeshCentral theme', () => {
    const page = template();
    assert.match(page, /querySelectorAll\('head link\[rel~="stylesheet"\], head style'\)/);
    assert.match(page, /getElementById\('theme-stylesheet'\)/);
    assert.match(page, /new MutationObserver\(adoptHost\)/);
    assert.match(page, /classList\.toggle\('night'/);
    assert.doesNotMatch(page, /prefers-color-scheme/);
});

test('every button of the page has an action, and every request exists on the server', () => {
    const page = template(), runs = fs.readFileSync(path.join(root, 'lib', 'runs.js'), 'utf8');
    const actions = page.slice(page.indexOf('const A={'), page.indexOf("document.addEventListener('click'"));
    const used = new Set([...page.matchAll(/btn\('([a-z0-9]+)'/g), ...page.matchAll(/data-a="([a-z0-9]+)"/g), ...page.matchAll(/card\('([a-z]+)'/g)].map((m) => m[1]));
    for (const name of used) assert.match(actions, new RegExp('(^|[\\n,{])' + name + '(:|,|\\()'), name);
    for (const m of page.matchAll(/(?:act|ask)\('([a-zA-Z]+)'/g)) assert.match(runs, new RegExp('\\n        ' + m[1] + ': \\['), m[1]);
});

/*eslint-env node*/
/**
 * Adds the example project Data Transfer (/f/dt) to the BIPv1 seed: a Producer passes a value to a Consumer through
 * a DataWire on every interaction. The Consumer never takes a value smaller than the last one it took (guard fresh),
 * so the engine can only make progress if the data really arrives. The guard accepts an equal value: JavaBIP 0.1.0
 * can ask it before the Producer's transition has raised the value, and as it does not ask again, a guard that
 * refused would stop the run. Needs the data items (scripts/add-data-wires.js).
 *
 *   node scripts/add-data-example.js src/seeds/BIPv1/BIPv1.webgmex
 *
 * Rewrites the seed in place. On a seed that has the example, it brings the guard and the description up to date;
 * running it again changes nothing.
 */
'use strict';
var path = require('path'),
    webgme = require('webgme-engine'),
    gmeConfig = require(path.join(__dirname, '..', 'config')),
    AdmZip = require('adm-zip');

function log(type, src, dst, transition) {
    return '  loggerJSON.log(componentPath, componentType, "' + src + '", "' + dst + '", "' + transition +
        '", stateToPath.get("' + src + '"), stateToPath.get("' + dst + '"), transitionToPath.get("' + transition +
        '"));\n';
}

var PRODUCER = {
        name: 'Producer',
        definitions: 'private int next = 1;\npublic int noOfTransitions = 0;\n',
        constructors: 'public Producer(String id) {\n  this();\n}\n',
        transition: {
            name: 'produce',
            method: 'public void produce() {\n  noOfTransitions++;\n  next++;\n' +
                log('Producer', 'ready', 'ready', 'produce') + '}\n'
        },
        data: ['DataOut', 'value', 'public Integer value() {\n  return next;\n}\n']
    },
    CONSUMER = {
        name: 'Consumer',
        definitions: 'private int last = 0;\nprivate int total = 0;\npublic int noOfTransitions = 0;\n',
        constructors: 'public Consumer(String id) {\n  this();\n}\n',
        transition: {
            name: 'consume',
            guard: 'fresh',
            method: 'public void consume(@Data(name = "value") Integer v) {\n  noOfTransitions++;\n  last = v;\n' +
                '  total += v;\n' + log('Consumer', 'ready', 'ready', 'consume') + '}\n'
        },
        guard: {
            name: 'fresh',
            method: 'public boolean fresh(@Data(name = "value") Integer v) {\n  return v != null && v >= last;\n}\n'
        },
        data: ['DataIn', 'value']
    };

var DESCRIPTION = 'A Producer passes a value to a Consumer through a DataWire on every interaction. ' +
    'The Consumer never takes a value smaller than the last one it took, so the engine runs only if the data ' +
    'arrives.';

async function main(seedFile) {
    webgme.addToRequireJsPaths(gmeConfig);
    var Core = webgme.requirejs('common/core/coreQ'),
        storageUtils = webgme.requirejs('common/storage/util'),
        Memory = require('webgme-engine/src/server/storage/memory'),
        Storage = require('webgme-engine/src/server/storage/safestorage'),
        Auth = require('webgme-engine/src/server/middleware/auth/memorygmeauth'),
        logger = webgme.Logger.create('add-data-example',
            {transports: [{transportType: 'Console', options: {level: 'error'}}]}, false),
        auth = new Auth(null, gmeConfig),
        storage, project, core, root, seed, commitHash, metas, byName, projects, p, ends, ports, items, connector, wire;
    gmeConfig.authentication.enable = false;

    await auth.connect();
    storage = new Storage(new Memory(logger, gmeConfig), logger, gmeConfig, auth);
    await storage.openDatabase();
    seed = JSON.parse(new AdmZip(seedFile).readAsText('project.json'));
    project = await storage.createProject({projectName: 'seed', username: gmeConfig.authentication.guestAccount});
    project.setUser(gmeConfig.authentication.guestAccount);
    commitHash = (await storageUtils.insertProjectJson(project, seed, {commitMessage: 'seed'})).hash;
    core = new Core(project, {globConf: gmeConfig, logger: logger});
    root = await core.loadRoot(seed.rootHash);
    metas = core.getAllMetaNodes(root);
    byName = function (name) {
        var node = Object.keys(metas).map(function (key) { return metas[key]; })
            .filter(function (n) { return core.getAttribute(n, 'name') === name; })[0];
        if (!node) {
            throw new Error('the seed has no ' + name + ': run scripts/add-data-wires.js first');
        }
        return node;
    };
    projects = await core.loadByPath(root, '/f');
    if ((await core.loadChildren(projects)).some(function (n) { return core.getRelid(n) === 'dt'; })) {
        var existing = await core.loadByPath(root, '/f/dt'),
            guard = await core.loadByPath(root, '/f/dt/c/g');
        if (core.getAttribute(guard, 'guardMethod') === CONSUMER.guard.method &&
            core.getAttribute(existing, 'briefDescription') === DESCRIPTION) {
            console.log('already has Data Transfer, nothing to do');
            return;
        }
        core.setAttribute(guard, 'guardMethod', CONSUMER.guard.method);
        core.setAttribute(existing, 'briefDescription', DESCRIPTION);
        await save('Data Transfer: the guard accepts an equal value');
        console.log('updated the guard and description of Data Transfer in ' + seedFile);
        return;
    }

    function node(base, parent, relid, attributes, position) {
        var n = core.createNode({parent: parent, base: byName(base), relid: relid});
        Object.keys(attributes || {}).forEach(function (key) { core.setAttribute(n, key, attributes[key]); });
        core.setRegistry(n, 'position', position || {x: 100, y: 100});
        return n;
    }

    p = node('Project', projects, 'dt', {
        name: 'Data Transfer',
        briefDescription: DESCRIPTION
    }, {x: 700, y: 260});
    ports = [];
    items = {};
    [PRODUCER, CONSUMER].forEach(function (spec, i) {
        var t = node('ComponentType', p, spec.name.charAt(0).toLowerCase(), {name: spec.name, cardinality: '1',
                definitions: spec.definitions, constructors: spec.constructors}, {x: 80 + i * 420, y: 80}),
            state = node('InitialState', t, 's', {name: 'ready'}, {x: 120, y: 120}),
            transition = node('EnforceableTransition', t, 't', {name: spec.transition.name,
                guardName: spec.transition.guard || '', transitionMethod: spec.transition.method});
        core.setPointer(transition, 'src', state);
        core.setPointer(transition, 'dst', state);
        if (spec.guard) {
            node('Guard', t, 'g', {name: spec.guard.name, guardMethod: spec.guard.method}, {x: 120, y: 320});
        }
        // A DataOut carries its getter; the generator writes its @Data line
        items[spec.data[0]] = node(spec.data[0], t, 'v', spec.data[2] ? {name: spec.data[1], dataMethod: spec.data[2]} :
            {name: spec.data[1]});
        ports.push(transition);
    });
    ends = ports.map(function (transition, i) {
        var end = node('Synchron', p, 'e' + i, {}, {x: 260 + i * 180, y: 400}),
            connection = node('Connection', p, 'c' + i);
        core.setPointer(connection, 'src', end);
        core.setPointer(connection, 'dst', transition);
        return end;
    });
    connector = node('Connector', p, 'k', {}, {x: 350, y: 480});
    core.setPointer(connector, 'src', ends[0]);
    core.setPointer(connector, 'dst', ends[1]);
    wire = node('DataWire', p, 'w', {}, {x: 350, y: 240});
    core.setPointer(wire, 'src', items.DataOut);
    core.setPointer(wire, 'dst', items.DataIn);

    await save('Data Transfer example');
    console.log('added Data Transfer at /f/dt to ' + seedFile);

    async function save(message) {
        var persisted = core.persist(root),
            result = await project.makeCommit(null, [commitHash], persisted.rootHash, persisted.objects, message),
            json = await storageUtils.getProjectJson(project, {commitHash: result.hash}),
            source = new AdmZip(seedFile),
            zip = new AdmZip();

        source.getEntries().filter(function (e) { return e.entryName !== 'project.json'; })
            .forEach(function (e) { zip.addFile(e.entryName, e.getData()); });
        json.kind = seed.kind;
        zip.addFile('project.json', Buffer.from(JSON.stringify(json)));
        zip.writeZip(seedFile);
    }
}

main(process.argv[2]).then(function () { process.exit(0); }, function (err) {
    console.error(err.stack);
    process.exit(1);
});

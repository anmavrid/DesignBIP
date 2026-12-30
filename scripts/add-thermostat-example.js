/*eslint-env node*/
/**
 * Adds the example project Room Heating (/f/th) to the BIPv1 seed: a Room and a Thermostat exchange data on every
 * interaction, in both directions. The Room reports its temperature, the Thermostat's guards decide on it whether the
 * heater goes on or off, and the Room learns whether it is heated. New readings are spontaneous events. Needs the
 * data items (scripts/add-data-wires.js).
 *
 *   node scripts/add-thermostat-example.js src/seeds/BIPv1/BIPv1.webgmex
 *
 * Rewrites the seed in place. Running it again changes nothing.
 */
'use strict';
var path = require('path'),
    webgme = require('webgme-engine'),
    gmeConfig = require(path.join(__dirname, '..', 'config')),
    AdmZip = require('adm-zip');

// key: the transition's key in transitionToPath; internal transitions all have the key '' (their name)
function log(src, dst, transition, key) {
    return '  loggerJSON.log(componentPath, componentType, "' + src + '", "' + dst + '", "' + transition +
        '", stateToPath.get("' + src + '"), stateToPath.get("' + dst + '"), transitionToPath.get("' +
        (key === undefined ? transition : key) + '"));\n';
}

var LOW = 190,
    HIGH = 220,
    ROOM = {
        name: 'Room',
        relid: 'r',
        position: {x: 80, y: 80},
        definitions: '// Temperature in tenths of a degree Celsius\nprivate int temperature = 180;\n' +
            'private boolean heated = false;\npublic int noOfTransitions = 0;\n',
        constructors: 'public Room(String id) {\n  this();\n}\n',
        states: [['idle', 'InitialState', {x: 120, y: 100}], ['measured', 'State', {x: 120, y: 320}]],
        transitions: [{
            type: 'SpontaneousTransition', name: 'measure', src: 'idle', dst: 'measured',
            method: 'public void measure() {\n  // A new reading: the heater warms the room, the outside cools it\n' +
                '  temperature += heated ? 5 : -3;\n  noOfTransitions++;\n' + log('idle', 'measured', 'measure') + '}\n'
        }, {
            type: 'EnforceableTransition', name: 'report', src: 'measured', dst: 'idle',
            method: 'public void report(@Data(name = "heating") Integer heating) {\n  heated = heating == 1;\n' +
                '  noOfTransitions++;\n' + log('measured', 'idle', 'report') + '}\n'
        }],
        data: [['DataOut', 'temperature', {dataMethod: 'public Integer temperature() {\n  return temperature;\n}\n',
            accessType: 'allowed', ports: 'report'}], ['DataIn', 'heating']],
        documentation: 'The Room model has two states, `idle` and `measured`. A new temperature reading is an event ' +
            'of the environment: the spontaneous transition `measure` takes the room from `idle` to `measured`. ' +
            'In this model the reading is computed: the room gets half a degree warmer when it is heated and 0.3 ' +
            'degrees cooler when it is not. The enforceable transition `report` takes the room back to `idle`. It ' +
            'offers the data `temperature` (in tenths of a degree), which is allowed on `report` only, and takes the ' +
            'data `heating` of the thermostat, so the room knows whether the heater is on.'
    },
    THERMOSTAT = {
        name: 'Thermostat',
        relid: 'h',
        position: {x: 500, y: 80},
        definitions: '// The heater, and the last temperature read (tenths of a degree)\nprivate boolean heaterOn = false;\n' +
            'private int last;\npublic int noOfTransitions = 0;\n',
        constructors: 'public Thermostat(String id) {\n  this();\n}\n',
        states: [['off', 'InitialState', {x: 120, y: 100}], ['offRead', 'State', {x: 380, y: 100}],
            ['on', 'State', {x: 120, y: 380}], ['onRead', 'State', {x: 380, y: 380}]],
        transitions: [['readOff', 'off', 'offRead'], ['readOn', 'on', 'onRead']].map(function (t) {
            return {
                type: 'EnforceableTransition', name: t[0], src: t[1], dst: t[2],
                method: 'public void ' + t[0] + '(@Data(name = "temperature") Integer t) {\n  last = t;\n' +
                    '  noOfTransitions++;\n' + log(t[1], t[2], t[0]) + '}\n'
            };
        }).concat([
            ['heatOn', 'offRead', 'on', 'cold', true], ['keepOff', 'offRead', 'off', '!cold'],
            ['heatOff', 'onRead', 'off', 'warm', false], ['keepOn', 'onRead', 'on', '!warm']
        ].map(function (t) {
            return {
                type: 'InternalTransition', name: 'internal', src: t[1], dst: t[2], guard: t[3],
                method: 'public void ' + t[0] + '() {\n' +
                    (t[4] !== undefined ? '  heaterOn = ' + t[4] + ';\n' : '') +
                    '  noOfTransitions++;\n' + log(t[1], t[2], t[0], '') + '}\n'
            };
        })),
        guards: [
            ['cold', 'public boolean cold() {\n  return last < ' + LOW + ';\n}\n'],
            ['warm', 'public boolean warm() {\n  return last > ' + HIGH + ';\n}\n']
        ],
        data: [['DataIn', 'temperature'], ['DataOut', 'heating', {
            dataMethod: 'public Integer heating() {\n  return heaterOn ? 1 : 0;\n}\n'}]],
        documentation: 'The Thermostat model has the states `off` and `on`, the state of the heater, and a state ' +
            'after each in which it has read the temperature. In `off` its enforceable transition `readOff`, in ' +
            '`on` its transition `readOn` takes the data `temperature` of the room and keeps it. Internal ' +
            'transitions then decide on that value: from `offRead` the heater goes `on` when the guard `cold` holds ' +
            '(below 19 degrees) and stays `off` otherwise (`!cold`); from `onRead` it goes `off` when `warm` holds ' +
            '(above 22 degrees) and stays `on` otherwise (`!warm`). The data `heating` tells the room whether the ' +
            'heater is on.'
    },
    PROJECT_DOC = 'A room is kept between 19 and 22 degrees by a thermostat that switches a heater on and off. The ' +
        'example shows data transfer between components: the data of a component is offered on its ports and ' +
        'passed to the other component along a DataWire when their ports interact.\n\n' +
        'The system consists of one room and one thermostat. The port `report` of the room must synchronize with ' +
        'a port of the thermostat, `readOff` or `readOn`, whichever its state offers, through two binary ' +
        'connectors. In each interaction, the data `temperature` of the room goes to the thermostat, and the data ' +
        '`heating` of the thermostat goes to the room. The thermostat then decides on the temperature it received, ' +
        'with internal transitions and their guards. New readings are spontaneous events ' +
        'of the room (`measure`); when the model runs on the JavaBIP engine, the run tells the room about them ' +
        'regularly. The temperature then rises while the heater is on and falls while it is off, swinging around ' +
        'the two limits: the room learns the state of the heater at its next report, one reading late.';

async function main(seedFile) {
    webgme.addToRequireJsPaths(gmeConfig);
    var storageUtils = webgme.requirejs('common/storage/util'),
        Core = webgme.requirejs('common/core/coreQ'),
        Memory = require('webgme-engine/src/server/storage/memory'),
        Storage = require('webgme-engine/src/server/storage/safestorage'),
        Auth = require('webgme-engine/src/server/middleware/auth/memorygmeauth'),
        logger = webgme.Logger.create('add-thermostat-example',
            {transports: [{transportType: 'Console', options: {level: 'error'}}]}, false),
        auth = new Auth(null, gmeConfig),
        storage, project, core, root, seed, commitHash, metas, byName, projects, p, types, items, k;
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
    if ((await core.loadChildren(projects)).some(function (n) { return core.getRelid(n) === 'th'; })) {
        console.log('already has Room Heating, nothing to do');
        return;
    }

    function node(base, parent, relid, attributes, position) {
        var n = core.createNode({parent: parent, base: byName(base), relid: relid});
        Object.keys(attributes || {}).forEach(function (key) { core.setAttribute(n, key, attributes[key]); });
        core.setRegistry(n, 'position', position || {x: 100, y: 100});
        return n;
    }

    p = node('Project', projects, 'th', {
        name: 'Room Heating',
        briefDescription: 'A thermostat keeps a room between 19 and 22 degrees. The room reports its temperature, ' +
            'the thermostat decides on it, and the room learns whether it is heated: data goes both ' +
            'ways in every interaction. New readings are spontaneous events.'
    }, {x: 860, y: 260});
    node('Documentation', p, 'd', {name: 'Documentation', documentation: PROJECT_DOC}, {x: 900, y: 24});
    types = {};
    items = {};
    [ROOM, THERMOSTAT].forEach(function (spec) {
        var t = node('ComponentType', p, spec.relid, {name: spec.name, cardinality: '1',
                definitions: spec.definitions, constructors: spec.constructors}, spec.position),
            states = {};
        types[spec.name] = {ports: {}};
        spec.states.forEach(function (s, i) {
            states[s[0]] = node(s[1], t, 's' + i, {name: s[0]}, s[2]);
        });
        spec.transitions.forEach(function (tr, i) {
            var n = node(tr.type, t, 't' + i, {name: tr.name, guardName: tr.guard || '', transitionMethod: tr.method},
                {x: 250, y: 100 + i * 60});
            core.setPointer(n, 'src', states[tr.src]);
            core.setPointer(n, 'dst', states[tr.dst]);
            types[spec.name].ports[tr.name] = n;
        });
        (spec.guards || []).forEach(function (g, i) {
            node('Guard', t, 'g' + i, {name: g[0], guardMethod: g[1]}, {x: 420, y: 100 + i * 120});
        });
        // A DataOut carries its getter; the generator writes its @Data line
        spec.data.forEach(function (d, i) {
            items[spec.name + '.' + d[1]] = node(d[0], t, 'v' + i, Object.assign({name: d[1]}, d[2] || {}),
                {x: 420, y: 360 + i * 100});
        });
        node('Documentation', t, 'd', {name: 'Documentation', documentation: spec.documentation}, {x: 600, y: 16});
    });

    // One binary connector from the room's report to each port of the thermostat
    ['readOff', 'readOn'].forEach(function (name, i) {
        var a = node('Synchron', p, 'a' + i, {}, {x: 330, y: 120 + i * 40}),
            b = node('Synchron', p, 'b' + i, {}, {x: 450, y: 120 + i * 40}),
            ca = node('Connection', p, 'ca' + i),
            cb = node('Connection', p, 'cb' + i),
            connector = node('Connector', p, 'k' + i);
        core.setPointer(ca, 'src', a);
        core.setPointer(ca, 'dst', types.Room.ports.report);
        core.setPointer(cb, 'src', b);
        core.setPointer(cb, 'dst', types.Thermostat.ports[name]);
        core.setPointer(connector, 'src', a);
        core.setPointer(connector, 'dst', b);
    });
    [['Room.temperature', 'Thermostat.temperature'], ['Thermostat.heating', 'Room.heating']].forEach(function (w, i) {
        var wire = node('DataWire', p, 'w' + i, {}, {x: 380, y: 360 + i * 80});
        core.setPointer(wire, 'src', items[w[0]]);
        core.setPointer(wire, 'dst', items[w[1]]);
    });

    // The seed's project documentation lists the examples
    k = (await core.loadChildren(projects)).filter(function (n) { return core.getRelid(n) === 'O'; })[0];
    if (k && core.getAttribute(k, 'documentation').indexOf('Room Heating') === -1) {
        core.setAttribute(k, 'documentation', core.getAttribute(k, 'documentation').replace(/\s*$/, '') + '\n\n' +
            'Components can also exchange data. A component type offers data (DataOut, with the method that ' +
            'gives the value) and takes data (DataIn, a parameter annotated `@Data` of a transition or guard ' +
            'method); a DataWire in the architecture connects the two, and the data passes when their ports ' +
            'interact. The project Room Heating shows it, together with spontaneous events; the project Data ' +
            'Transfer is the smallest example.\n');
    }

    var persisted = core.persist(root),
        result = await project.makeCommit(null, [commitHash], persisted.rootHash, persisted.objects,
            'Room Heating example'),
        json = await storageUtils.getProjectJson(project, {commitHash: result.hash}),
        source = new AdmZip(seedFile),
        zip = new AdmZip();

    source.getEntries().filter(function (e) { return e.entryName !== 'project.json'; })
        .forEach(function (e) { zip.addFile(e.entryName, e.getData()); });
    json.kind = seed.kind;
    zip.addFile('project.json', Buffer.from(JSON.stringify(json)));
    zip.writeZip(seedFile);
    console.log('added Room Heating at /f/th to ' + seedFile);
}

main(process.argv[2]).then(function () { process.exit(0); }, function (err) {
    console.error(err.stack);
    process.exit(1);
});

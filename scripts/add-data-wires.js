/*eslint-env node*/
/**
 * Adds data transfer to the BIPv1 language: DataOut and DataIn items on a component type, and DataWire connections
 * from a DataOut to a DataIn. ArchitectureSpecGenerator writes each wire into the glue as JavaBIP's
 * <data><wire><from/><to/></wire></data>; the @Data annotations themselves stay in the user's Java code.
 *
 *   node scripts/add-data-wires.js src/seeds/BIPv1/BIPv1.webgmex
 *
 * Rewrites the seed in place. Running it again changes nothing.
 */
'use strict';
var path = require('path'),
    fs = require('fs'),
    webgme = require('webgme-engine'),
    gmeConfig = require(path.join(__dirname, '..', 'config')),
    AdmZip = require('adm-zip');

async function main(seedFile) {
    webgme.addToRequireJsPaths(gmeConfig);
    var Core = webgme.requirejs('common/core/coreQ'),
        storageUtils = webgme.requirejs('common/storage/util'),
        Memory = require('webgme-engine/src/server/storage/memory'),
        Storage = require('webgme-engine/src/server/storage/safestorage'),
        Auth = require('webgme-engine/src/server/middleware/auth/memorygmeauth'),
        logger = webgme.Logger.create('add-data-wires', {transports: [{transportType: 'Console', options: {level: 'error'}}]}, false),
        auth = new Auth(null, gmeConfig),
        storage, project, core, root, seed, commitHash, metas, byName, sheet;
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
        return Object.keys(metas).map(function (p) { return metas[p]; })
            .filter(function (n) { return core.getAttribute(n, 'name') === name; })[0];
    };
    if (byName('DataWire')) {
        console.log('already has DataWire, nothing to do');
        return;
    }
    sheet = core.getRegistry(root, 'MetaSheets')[0].SetID;

    function metaNode(name, base, position, registry) {
        var node = core.createNode({parent: byName('Language'), base: base});
        core.setAttribute(node, 'name', name);
        core.addMember(root, 'MetaAspectSet', node);
        core.addMember(root, sheet, node);
        core.setMemberRegistry(root, sheet, core.getPath(node), 'position', position);
        Object.keys(registry).forEach(function (key) { core.setRegistry(node, key, registry[key]); });
        return node;
    }

    var FCO = byName('FCO'),
        dataItem = metaNode('DataItem', FCO, {x: 1180, y: 140},
            {isPort: true, isAbstract: true, decorator: 'ModelDecorator', DisplayFormat: '$name'}),
        dataOut = metaNode('DataOut', dataItem, {x: 1100, y: 260}, {isAbstract: false, color: '#cce5ff'}),
        dataIn = metaNode('DataIn', dataItem, {x: 1260, y: 260}, {isAbstract: false, color: '#e5ffcc'}),
        dataWire = metaNode('DataWire', FCO, {x: 1180, y: 380},
            {DisplayFormat: '', color: '#3366ff', lineStyle: '-.', lineEndArrow: 'block-wide-long'});

    core.setPointerMetaTarget(dataWire, 'src', dataOut, -1, 1);
    core.setPointerMetaLimits(dataWire, 'src', 1, 1);
    core.setPointerMetaTarget(dataWire, 'dst', dataIn, -1, 1);
    core.setPointerMetaLimits(dataWire, 'dst', 1, 1);

    core.setChildMeta(byName('ComponentType'), dataItem);
    ['Project', 'CompoundType', 'ArchitectureStyle'].forEach(function (name) {
        core.setChildMeta(byName(name), dataWire);
    });

    var persisted = core.persist(root),
        result = await project.makeCommit(null, [commitHash], persisted.rootHash, persisted.objects,
            'DataItem, DataOut, DataIn and DataWire'),
        json = await storageUtils.getProjectJson(project, {commitHash: result.hash}),
        source = new AdmZip(seedFile),
        zip = new AdmZip();

    source.getEntries().filter(function (e) { return e.entryName !== 'project.json'; })
        .forEach(function (e) { zip.addFile(e.entryName, e.getData()); });
    json.kind = seed.kind;
    zip.addFile('project.json', Buffer.from(JSON.stringify(json)));
    zip.writeZip(seedFile);
    console.log('added DataItem, DataOut, DataIn, DataWire to ' + seedFile);
}

main(process.argv[2]).then(function () { process.exit(0); }, function (err) {
    console.error(err.stack);
    process.exit(1);
});

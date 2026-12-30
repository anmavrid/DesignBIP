/*eslint-env node*/
/**
 * Fixes the example project Switchable Routes (/f/t) of the BIPv1 seed so that its spontaneous transition can
 * happen. Route's guard finished always held, so the internal transition always took the route from wait to done,
 * and end (guarded by !finished) never could. Now a route counts the batch it is still processing: every second
 * start leaves one, isFinished checks it, and end clears it, as the example's documentation describes.
 *
 *   node scripts/fix-switchable-routes.js src/seeds/BIPv1/BIPv1.webgmex
 *
 * Rewrites the seed in place. Running it again changes nothing.
 */
'use strict';
var path = require('path'),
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
        logger = webgme.Logger.create('fix-switchable-routes',
            {transports: [{transportType: 'Console', options: {level: 'error'}}]}, false),
        auth = new Auth(null, gmeConfig),
        storage, project, core, root, seed, commitHash, route, children, doc, finished, end, start;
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
    route = await core.loadByPath(root, '/f/t/1');
    if (core.getAttribute(route, 'definitions').indexOf('inFlight') !== -1) {
        console.log('Switchable Routes already fixed, nothing to do');
        return;
    }
    children = await core.loadChildren(route);
    function child(type, name) {
        return children.filter(function (n) {
            return core.getAttribute(core.getMetaType(n), 'name') === type &&
                (name === undefined || core.getAttribute(n, 'name') === name);
        })[0];
    }
    finished = child('Guard', 'finished');
    end = child('SpontaneousTransition', 'end');
    start = child('EnforceableTransition', 'on');
    doc = child('Documentation');

    core.setAttribute(route, 'definitions', '  public int noOfTransitions;\n  private String routeId;\n' +
        '  // Without Camel: every second start of the route leaves a batch in processing when it is switched off\n' +
        '  private int started;\n  private int inFlight;\n');
    core.setAttribute(start, 'transitionMethod', core.getAttribute(start, 'transitionMethod')
        .replace('\t\tnoOfTransitions++;', '\t\tstarted++;\n\t\tinFlight = started % 2;\n\t\tnoOfTransitions++;'));
    core.setAttribute(finished, 'guardMethod', '\tpublic boolean isFinished() {\n      return inFlight == 0;\n' +
        '\t\t//return camelContext.getInflightRepository().size(routeId) == 0;\n\t}');
    core.setAttribute(end, 'transitionMethod', core.getAttribute(end, 'transitionMethod')
        .replace('      noOfTransitions++;', '      inFlight = 0;\n      noOfTransitions++;'));
    core.setAttribute(doc, 'documentation', core.getAttribute(doc, 'documentation')
        .replace('The guard `g` is used', 'The guard `finished` is used') +
        ' In this model, which runs without Camel, every second start of a route leaves a batch in processing, so ' +
        'both ways to `done` occur when the model runs on the engine: the run tells the routes about the `end` ' +
        'event regularly.');
    if (core.getAttribute(start, 'transitionMethod').indexOf('inFlight') === -1 ||
        core.getAttribute(end, 'transitionMethod').indexOf('inFlight') === -1) {
        throw new Error('the methods of on and end are not as expected');
    }

    var persisted = core.persist(root),
        result = await project.makeCommit(null, [commitHash], persisted.rootHash, persisted.objects,
            'Switchable Routes: the spontaneous end can happen'),
        json = await storageUtils.getProjectJson(project, {commitHash: result.hash}),
        source = new AdmZip(seedFile),
        zip = new AdmZip();

    source.getEntries().filter(function (e) { return e.entryName !== 'project.json'; })
        .forEach(function (e) { zip.addFile(e.entryName, e.getData()); });
    json.kind = seed.kind;
    zip.addFile('project.json', Buffer.from(JSON.stringify(json)));
    zip.writeZip(seedFile);
    console.log('fixed Switchable Routes in ' + seedFile);
}

main(process.argv[2]).then(function () { process.exit(0); }, function (err) {
    console.error(err.stack);
    process.exit(1);
});

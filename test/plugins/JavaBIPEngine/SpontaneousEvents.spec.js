/*jshint node:true, mocha:true*/
/**
 * Spontaneous transitions in a run: the run program tells the components about their spontaneous ports, so JavaBIP
 * can take them. In Switchable Routes a route switched off waits for the batch it is processing: when there is none
 * the internal transition (/f/t/1/U, guard finished) takes it from wait to done, otherwise the spontaneous end
 * (/f/t/1/u, guard !finished) does, when the event comes. Every second start leaves a batch.
 */
'use strict';
var testFixture = require('../../globals'),
    fs = require('fs'),
    path = require('path');

describe('Spontaneous events in a run', function () {
    var gmeConfig = testFixture.getGmeConfig(),
        expect = testFixture.expect,
        logger = testFixture.logger.fork('SpontaneousEvents'),
        PluginCliManager = testFixture.WebGME.PluginCliManager,
        projectName = 'testSpontaneous',
        project,
        gmeAuth,
        storage,
        commitHash;

    this.timeout(120000);

    before(function (done) {
        testFixture.clearDBAndGetGMEAuth(gmeConfig, projectName)
            .then(function (gmeAuth_) {
                gmeAuth = gmeAuth_;
                storage = testFixture.getMemoryStorage(logger, gmeConfig, gmeAuth);
                return storage.openDatabase();
            })
            .then(function () {
                return testFixture.importProject(storage, {
                    projectSeed: path.join(__dirname, '..', '..', '..', 'src', 'seeds', 'BIPv1', 'BIPv1.webgmex'),
                    projectName: projectName,
                    branchName: 'master',
                    logger: logger,
                    gmeConfig: gmeConfig
                });
            })
            .then(function (importResult) {
                project = importResult.project;
                commitHash = importResult.commitHash;
                return project.createBranch('test', commitHash);
            })
            .nodeify(done);
    });

    after(function (done) {
        storage.closeDatabase()
            .then(function () {
                return gmeAuth.unload();
            })
            .nodeify(done);
    });

    // Commits a change of the seed (core, root) and gives its hash
    function changed(change, message) {
        var Core = testFixture.requirejs('common/core/coreQ'),
            core = new Core(project, {globConf: gmeConfig, logger: logger});
        return project.getCommitObject(commitHash)
            .then(function (commit) {
                return core.loadRoot(commit.root);
            })
            .then(function (root) {
                return Promise.resolve(change(core, root))
                    .then(function () {
                        var persisted = core.persist(root);
                        return project.makeCommit(null, [commitHash], persisted.rootHash, persisted.objects, message);
                    });
            })
            .then(function (result) {
                return result.hash;
            });
    }

    function runOn(hash, callback) {
        var manager = new PluginCliManager(null, logger, gmeConfig),
            before = fs.existsSync('projectOutputs') ? fs.readdirSync('projectOutputs') : [];
        manager.executePlugin('JavaBIPEngine', {transitions: 60, cardinality: 1, n: 2}, {
            project: project,
            commitHash: hash,
            branchName: 'test',
            activeNode: '/f/t'
        }, function (err, pluginResult) {
            var dir = fs.existsSync('projectOutputs') && fs.readdirSync('projectOutputs').filter(function (name) {
                return before.indexOf(name) === -1 && name.indexOf('SwitchableRoutes') === 0;
            })[0];
            callback(err, pluginResult, dir && path.join('projectOutputs', dir));
        });
    }

    it('takes both ways out of wait in Switchable Routes, the spontaneous end among them', function (done) {
        runOn(commitHash, function (err, pluginResult, dir) {
            try {
                var test = fs.readFileSync(path.join(dir, 'SwitchableRoutes.java'), 'utf8'),
                    output = fs.readFileSync(path.join(dir, 'engineOutput.json'), 'utf8');
                expect(err).to.equal(null);
                expect(pluginResult.success).to.equal(true);
                expect(test).to.include('new String[]{"end"}');
                expect(output.match(/"id":\s*"\/f\/t\/1\/u"/g).length).to.be.at.least(2);
                expect(output.match(/"id":\s*"\/f\/t\/1\/U"/g).length).to.be.at.least(2);
                done();
            } catch (e) {
                done(e);
            }
        });
    });

    it('does not fire a spontaneous transition that takes data, says so, and stops when stuck', function (done) {
        this.timeout(180000);
        changed(function (core, root) {
            return core.loadByPath(root, '/f/t/1/u').then(function (end) {
                core.setAttribute(end, 'transitionMethod', core.getAttribute(end, 'transitionMethod')
                    .replace('spontaneousEnd()', 'spontaneousEnd(@org.javabip.annotations.Data(name = "reason") String reason)'));
            });
        }, 'end takes data').then(function (hash) {
            runOn(hash, function (err, pluginResult, dir) {
                try {
                    var test = fs.readFileSync(path.join(dir, 'SwitchableRoutes.java'), 'utf8');
                    expect(err).to.equal(null);
                    expect(pluginResult.success).to.equal(true);
                    expect(test).not.to.include('new String[]{"end"}');
                    expect(pluginResult.messages.map(function (m) {
                        return m.message;
                    }).join('\n')).to.include('Spontaneous transition [end] of component type [Route] takes data');
                    // A route that started for the first time keeps a batch, and only end could finish it
                    expect(pluginResult.messages.map(function (m) {
                        return m.message;
                    }).join('\n')).to.include('The model made no transition for 20 seconds');
                    done();
                } catch (e) {
                    done(e);
                }
            });
        }).catch(done);
    });
});

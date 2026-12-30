/*jshint node:true, mocha:true*/
/**
 * The Room Heating example of the seed (/f/th): the generators accept it, and on the JavaBIP engine the data decides
 * the run. The room starts at 18 degrees with the heater off, so the thermostat must switch on first; the room then
 * warms past 22 degrees and the thermostat switches off, and so on. The thermostat decides only on the temperature
 * that arrives with each interaction.
 */
'use strict';
var testFixture = require('../../globals'),
    fs = require('fs'),
    path = require('path');

describe('Room Heating example', function () {
    var gmeConfig = testFixture.getGmeConfig(),
        expect = testFixture.expect,
        logger = testFixture.logger.fork('Thermostat'),
        PluginCliManager = testFixture.WebGME.PluginCliManager,
        projectName = 'testThermostat',
        project,
        gmeAuth,
        storage,
        commitHash;

    this.timeout(120000);

    function run(pluginName, pluginConfig, callback, hash) {
        var manager = new PluginCliManager(null, logger, gmeConfig);
        manager.executePlugin(pluginName, pluginConfig, {
            project: project,
            commitHash: hash || commitHash,
            branchName: 'test',
            activeNode: '/f/th'
        }, callback);
    }

    function messagesOf(pluginResult) {
        return pluginResult.messages.map(function (m) {
            return m.message;
        }).join('\n');
    }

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

    ['ArchitectureSpecGenerator', 'BehaviorSpecGenerator'].forEach(function (pluginName) {
        it('passes ' + pluginName + ' without messages', function (done) {
            run(pluginName, {}, function (err, pluginResult) {
                try {
                    expect(err).to.equal(null);
                    expect(messagesOf(pluginResult)).to.equal('');
                    expect(pluginResult.success).to.equal(true);
                    done();
                } catch (e) {
                    done(e);
                }
            });
        });
    });

    it('runs on the engine: the temperature decides when the heater goes on and off', function (done) {
        var before = fs.existsSync('projectOutputs') ? fs.readdirSync('projectOutputs') : [];
        run('JavaBIPEngine', {transitions: 80, cardinality: 1}, function (err, pluginResult) {
            try {
                var dir = fs.readdirSync('projectOutputs').filter(function (name) {
                        return before.indexOf(name) === -1 && name.indexOf('RoomHeating') === 0;
                    })[0],
                    output = JSON.parse(fs.readFileSync(path.join('projectOutputs', dir, 'engineOutput.json'),
                        'utf8')),
                    names = JSON.stringify(output).match(/"name":"(heatOn|keepOff|heatOff|keepOn)"/g)
                        .map(function (text) {
                            return text.slice(8, -1);
                        });
                expect(err).to.equal(null);
                expect(pluginResult.success).to.equal(true);
                expect(messagesOf(pluginResult)).to.equal('');
                // From 18.0 degrees, cooling by 0.3 then warming by 0.5 a reading: on at once, off past 22.0
                expect(names[0]).to.equal('heatOn');
                expect(names.indexOf('heatOff')).to.be.above(0);
                expect(names.slice(1, names.indexOf('heatOff')).every(function (name) {
                    return name === 'keepOn';
                })).to.equal(true);
                expect(names.indexOf('keepOff')).to.be.above(names.indexOf('heatOff'));
                done();
            } catch (e) {
                done(e);
            }
        });
    });

    it('reports a project named like one of its component types', function (done) {
        var Core = testFixture.requirejs('common/core/coreQ'),
            core = new Core(project, {globConf: gmeConfig, logger: logger});
        project.getCommitObject(commitHash)
            .then(function (commit) {
                return core.loadRoot(commit.root);
            })
            .then(function (root) {
                return core.loadByPath(root, '/f/th').then(function (p) {
                    core.setAttribute(p, 'name', 'Thermostat');
                    var persisted = core.persist(root);
                    return project.makeCommit(null, [commitHash], persisted.rootHash, persisted.objects, 'rename');
                });
            })
            .then(function (result) {
                run('JavaBIPEngine', {transitions: 10, cardinality: 1}, function (err, pluginResult) {
                    try {
                        expect(pluginResult.success).to.equal(false);
                        expect(pluginResult.error).to.include('The project is named like its component type ' +
                            '[Thermostat]');
                        done();
                    } catch (e) {
                        done(e);
                    }
                }, result.hash);
            })
            .catch(done);
    });
});

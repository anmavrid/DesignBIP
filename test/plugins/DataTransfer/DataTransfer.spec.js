/*jshint node:true, mocha:true*/
/**
 * Data transfer between components: the Data Transfer example of the seed runs on the JavaBIP engine with its
 * DataWire in the glue, and the generators report data items that do not match the Java code or have no wire.
 */
'use strict';
var testFixture = require('../../globals'),
    fs = require('fs'),
    path = require('path');

describe('Data transfer', function () {
    var gmeConfig = testFixture.getGmeConfig(),
        expect = testFixture.expect,
        logger = testFixture.logger.fork('DataTransfer'),
        PluginCliManager = testFixture.WebGME.PluginCliManager,
        projectName = 'testDataTransfer',
        project,
        gmeAuth,
        storage,
        commitHash;

    this.timeout(60000);

    function run(pluginName, pluginConfig, hash, callback) {
        var manager = new PluginCliManager(null, logger, gmeConfig);
        manager.executePlugin(pluginName, pluginConfig, {
            project: project,
            commitHash: hash,
            branchName: 'test',
            activeNode: '/f/dt'
        }, callback);
    }

    // Commits a change of the Data Transfer project on top of the seed and gives its hash
    function changed(change) {
        var Core = testFixture.requirejs('common/core/coreQ'),
            core = new Core(project, {globConf: gmeConfig, logger: logger});
        return project.getCommitObject(commitHash)
            .then(function (commit) {
                return core.loadRoot(commit.root);
            })
            .then(function (root) {
                return core.loadByPath(root, '/f/dt')
                    .then(function (p) {
                        return change(core, p);
                    })
                    .then(function () {
                        var persisted = core.persist(root);
                        return project.makeCommit(null, [commitHash], persisted.rootHash, persisted.objects,
                            'change');
                    });
            })
            .then(function (result) {
                return result.hash;
            });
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

    it('runs on the engine: the Consumer takes the values the Producer gives', function (done) {
        var before = fs.existsSync('projectOutputs') ? fs.readdirSync('projectOutputs') : [];
        run('JavaBIPEngine', {transitions: 20, cardinality: 1}, commitHash, function (err, pluginResult) {
            try {
                var dir, glue, output, consumed;
                expect(err).to.equal(null);
                expect(pluginResult.success).to.equal(true);
                dir = fs.readdirSync('projectOutputs').filter(function (name) {
                    return before.indexOf(name) === -1 && name.indexOf('DataTransfer') === 0;
                })[0];
                glue = fs.readFileSync(path.join('projectOutputs', dir, 'Glue.xml'), 'utf8');
                expect(glue).to.include('<data><wire><from id="value" specType="/f/dt/p"/>' +
                    '<to id="value" specType="/f/dt/c"/></wire></data>');
                output = JSON.parse(fs.readFileSync(path.join('projectOutputs', dir, 'engineOutput.json'), 'utf8'));
                consumed = JSON.stringify(output).split('"consume"').length - 1;
                // Each step needs a fresh value: without the data the guard never holds and nothing runs
                expect(consumed).to.be.at.least(10);
                done();
            } catch (e) {
                done(e);
            }
        });
    });

    it('reports a DataOut without its @Data method', function (done) {
        changed(function (core, p) {
            return core.loadChild(p, 'p').then(function (producer) {
                core.setAttribute(producer, 'definitions', 'private int next = 1;\npublic int noOfTransitions = 0;\n');
            });
        }).then(function (hash) {
            run('BehaviorSpecGenerator', {}, hash, function (err, pluginResult) {
                try {
                    expect(pluginResult.success).to.equal(false);
                    expect(messagesOf(pluginResult)).to.include('DataOut [value] of component type [Producer] ' +
                        'has no method annotated @Data(name = "value")');
                    done();
                } catch (e) {
                    done(e);
                }
            });
        }).catch(done);
    });

    it('reports a @Data parameter without a DataIn, and a DataIn nobody uses', function (done) {
        changed(function (core, p) {
            return core.loadChild(p, 'c')
                .then(function (consumer) {
                    return core.loadChild(consumer, 'v');
                })
                .then(function (dataIn) {
                    core.setAttribute(dataIn, 'name', 'amount');
                });
        }).then(function (hash) {
            run('BehaviorSpecGenerator', {}, hash, function (err, pluginResult) {
                try {
                    var messages = messagesOf(pluginResult);
                    expect(pluginResult.success).to.equal(false);
                    expect(messages).to.include('DataIn [amount] of component type [Consumer] is not used');
                    expect(messages).to.include('takes data [value], but the component type has no DataIn');
                    done();
                } catch (e) {
                    done(e);
                }
            });
        }).catch(done);
    });

    it('reports a DataIn with no wire into it', function (done) {
        changed(function (core, p) {
            return core.loadChild(p, 'w').then(function (wire) {
                core.deleteNode(wire);
            });
        }).then(function (hash) {
            run('ArchitectureSpecGenerator', {}, hash, function (err, pluginResult) {
                try {
                    expect(pluginResult.success).to.equal(false);
                    expect(messagesOf(pluginResult)).to.include('DataIn [value] of component type [Consumer] has ' +
                        'no DataWire into it');
                    done();
                } catch (e) {
                    done(e);
                }
            });
        }).catch(done);
    });

    it('generates the Java of the example without violations', function (done) {
        run('BehaviorSpecGenerator', {}, commitHash, function (err, pluginResult) {
            try {
                expect(err).to.equal(null);
                expect(pluginResult.success).to.equal(true);
                done();
            } catch (e) {
                done(e);
            }
        });
    });
});

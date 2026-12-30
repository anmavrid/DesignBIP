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

    // Runs the engine on a commit and gives the folder of its outputs
    function runEngine(hash, callback) {
        var before = fs.existsSync('projectOutputs') ? fs.readdirSync('projectOutputs') : [];
        run('JavaBIPEngine', {transitions: 20, cardinality: 1}, hash, function (err, pluginResult) {
            var dir = fs.existsSync('projectOutputs') && fs.readdirSync('projectOutputs').filter(function (name) {
                return before.indexOf(name) === -1 && name.indexOf('DataTransfer') === 0;
            })[0];
            callback(err, pluginResult, dir && path.join('projectOutputs', dir));
        });
    }

    function consumedIn(dir) {
        var output = JSON.parse(fs.readFileSync(path.join(dir, 'engineOutput.json'), 'utf8'));
        return JSON.stringify(output).split('"consume"').length - 1;
    }

    it('runs on the engine: the Consumer takes the values the Producer gives', function (done) {
        runEngine(commitHash, function (err, pluginResult, dir) {
            try {
                expect(err).to.equal(null);
                expect(pluginResult.success).to.equal(true);
                expect(fs.readFileSync(path.join(dir, 'Glue.xml'), 'utf8')).to.include(
                    '<data><wire><from id="value" specType="/f/dt/p"/><to id="value" specType="/f/dt/c"/></wire></data>');
                // The getter is the DataOut's data method, with the @Data line the generator writes
                expect(fs.readFileSync(path.join(dir, 'Producer.java'), 'utf8')).to.include(
                    '@Data(name = "value")\npublic Integer value() {');
                // Each step needs a value from the Producer: without the data the guard never holds and nothing runs.
                // The guard takes an equal value, so a stale read (JavaBIP 0.1.0 can ask before produce has run) does not
                // stop the run before 10 steps.
                expect(consumedIn(dir)).to.be.at.least(10);
                done();
            } catch (e) {
                done(e);
            }
        });
    });

    it('writes the access type and the ports of a DataOut into its @Data line', function (done) {
        changed(function (core, p) {
            return core.loadByPath(core.getRoot(p), '/f/dt/p/v').then(function (dataOut) {
                core.setAttribute(dataOut, 'accessType', 'allowed');
                core.setAttribute(dataOut, 'ports', 'produce');
            });
        }).then(function (hash) {
            runEngine(hash, function (err, pluginResult, dir) {
                try {
                    expect(err).to.equal(null);
                    expect(pluginResult.success).to.equal(true);
                    expect(fs.readFileSync(path.join(dir, 'Producer.java'), 'utf8')).to.include(
                        '@Data(name = "value", accessTypePort = DataOut.AccessType.allowed, ports = {"produce"})\n' +
                        'public Integer value() {');
                    expect(consumedIn(dir)).to.be.at.least(10);
                    done();
                } catch (e) {
                    done(e);
                }
            });
        }).catch(done);
    });

    function generatorSays(change, expectations, done) {
        changed(change).then(function (hash) {
            run('BehaviorSpecGenerator', {}, hash, function (err, pluginResult) {
                try {
                    var messages = messagesOf(pluginResult);
                    if (expectations.length === 0) {
                        expect(messages).to.equal('');
                        expect(pluginResult.success).to.equal(true);
                    } else {
                        expect(pluginResult.success).to.equal(false);
                        expectations.forEach(function (text) {
                            expect(messages).to.include(text);
                        });
                    }
                    done();
                } catch (e) {
                    done(e);
                }
            });
        }).catch(done);
    }

    function dataOut(core, p) {
        return core.loadByPath(core.getRoot(p), '/f/dt/p/v');
    }

    var GETTER = '@Data(name = "value")\npublic Integer value() {\n  return next;\n}\n',
        FIELDS = 'private int next = 1;\npublic int noOfTransitions = 0;\n';

    it('reports a DataOut without its getter', function (done) {
        generatorSays(function (core, p) {
            return dataOut(core, p).then(function (node) {
                core.setAttribute(node, 'dataMethod', '');
            });
        }, ['DataOut [value] of component type [Producer] has no getter'], done);
    });

    it('reports a getter written both as the data method and in the definitions', function (done) {
        generatorSays(function (core, p) {
            return core.loadChild(p, 'p').then(function (producer) {
                core.setAttribute(producer, 'definitions', FIELDS + '\n' + GETTER.replace('value()', 'again()'));
            });
        }, ['DataOut [value] of component type [Producer] has more than one getter',
            'Its data method already has one: please remove the other from the definitions.'], done);
    });

    it('reports a port of a DataOut that is not a transition', function (done) {
        generatorSays(function (core, p) {
            return dataOut(core, p).then(function (node) {
                core.setAttribute(node, 'ports', 'produce, nope');
            });
        }, ['DataOut [value] of component type [Producer] lists port [nope]'], done);
    });

    it('accepts a getter in the definitions when the data method is empty (models made before it)', function (done) {
        generatorSays(function (core, p) {
            return dataOut(core, p).then(function (node) {
                core.setAttribute(node, 'dataMethod', '');
                return core.loadChild(p, 'p');
            }).then(function (producer) {
                core.setAttribute(producer, 'definitions', FIELDS + '\n' + GETTER);
            });
        }, [], done);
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

    it('accepts a @Data parameter without a DataIn in a spontaneous transition: the event brings it', function (done) {
        changed(function (core, p) {
            return core.loadByPath(core.getRoot(p), '/f/t/1/u').then(function (end) {
                core.setAttribute(end, 'transitionMethod', core.getAttribute(end, 'transitionMethod')
                    .replace('spontaneousEnd()', 'spontaneousEnd(@Data(name = "reason") String reason)'));
            });
        }).then(function (hash) {
            var manager = new PluginCliManager(null, logger, gmeConfig);
            manager.executePlugin('BehaviorSpecGenerator', {}, {
                project: project,
                commitHash: hash,
                branchName: 'test',
                activeNode: '/f/t'
            }, function (err, pluginResult) {
                try {
                    expect(messagesOf(pluginResult)).to.equal('');
                    expect(pluginResult.success).to.equal(true);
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

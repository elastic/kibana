/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

require('@kbn/setup-node-env');

var kbnServerHelpers = require('@kbn/core-test-helpers-kbn-server');

kbnServerHelpers.runGenerateMigratorManifestCli().catch(function (error) {
  var message = error instanceof Error && error.stack ? error.stack : String(error);
  process.stderr.write(message + '\n');
  process.exitCode = 1;
});

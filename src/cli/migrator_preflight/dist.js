/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

process.exitCode = 1;

const handleFatalError = (kind, err) => {
  process.exitCode = 1;
  try {
    const message = err instanceof Error ? err.message : String(err);
    const scrubbed = message
      .replace(/([a-z][a-z0-9+.-]*:\/\/)([^/\s@]+)@/gi, '$1[REDACTED]@')
      .replace(/\b(Bearer|Basic|ApiKey)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]');
    process.stderr.write(`Migrator preflight ${kind}: ${scrubbed}\n`);
  } catch {
    // Never risk masking non-zero exit with a secondary logging failure.
  }
  process.exit(1);
};

process.on('unhandledRejection', (reason) => handleFatalError('unhandledRejection', reason));
process.on('uncaughtException', (error) => handleFatalError('uncaughtException', error));

require('@kbn/setup-node-env/harden');

const { runMigratorPreflightCli } = require('./cli_migrator_preflight');

runMigratorPreflightCli(process.argv)
  .then((result) => {
    if (result && result.ok === true) {
      process.exitCode = 0;
    } else {
      process.exitCode = 1;
    }
  })
  .catch((error) => handleFatalError('fatalError', error));

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Builds the Jest runtime used by `node scripts/jest_import_report` on top of `Runtime`, the
 * runtime the config's lazy-require mode uses. It records every module a test file loads into its
 * module registry (setup files included, Jest's own internal modules excluded) with the module
 * that first required it, and writes the list to `$KBN_JEST_IMPORT_REPORT_DIR` when the test
 * file's runtime is torn down.
 *
 * Plain JavaScript because Jest requires it in its workers without a transform.
 */

const Crypto = require('crypto');
const Fs = require('fs');
const Path = require('path');

/**
 * @param {typeof import('jest-runtime').default} Runtime
 * @returns {typeof import('jest-runtime').default}
 */
const createImportReportRuntime = (Runtime) =>
  class ImportReportRuntime extends Runtime {
    /** @type {Map<string, string | null>} module path -> path of the module that first loaded it */
    #modules = new Map();
    #testPath;

    constructor(
      config,
      environment,
      resolver,
      transformer,
      cacheFS,
      coverageOptions,
      testPath,
      ...rest
    ) {
      super(
        config,
        environment,
        resolver,
        transformer,
        cacheFS,
        coverageOptions,
        testPath,
        ...rest
      );
      this.#testPath = testPath;
    }

    _loadModule(localModule, from, moduleName, modulePath, options, moduleRegistry) {
      if (moduleRegistry !== this._internalModuleRegistry && !this.#modules.has(modulePath)) {
        // Jest passes the module's own path as `from` when it loads a setup or test file directly.
        this.#modules.set(modulePath, moduleName ? from : null);
      }

      return super._loadModule(localModule, from, moduleName, modulePath, options, moduleRegistry);
    }

    teardown() {
      const reportDir = process.env.KBN_JEST_IMPORT_REPORT_DIR;
      if (reportDir) {
        const name = Crypto.createHash('sha1').update(this.#testPath).digest('hex');
        Fs.writeFileSync(
          Path.join(reportDir, `${name}.json`),
          JSON.stringify({ testPath: this.#testPath, modules: [...this.#modules] })
        );
      }

      super.teardown();
    }
  };

module.exports = { createImportReportRuntime };

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Jest runtime used with KBN_JEST_LAZY_REQUIRE. A lazily required module can first load while a
 * test runs, so this runtime makes loading a module behave as it does at import time:
 *
 *  - React's current dispatcher is hidden while a module executes. React would otherwise count
 *    hooks the module calls (styled-components calls `useRef()` when a styled component is
 *    created, to detect creation inside a render) as hooks of the component being rendered.
 *  - When a test has replaced the filesystem with mock-fs, modules are resolved and read from the
 *    real filesystem.
 *
 * Plain JavaScript because Jest requires it in its workers without a transform.
 */

const { default: Runtime } = require('jest-runtime');

const REACT_PATH = require.resolve('react');
// mock-fs replaces the filesystem by setting `_mockedBinding` on the process-wide fs binding,
// which Jest's own module loading uses too.
const fsBinding = process.binding('fs');

class LazyRequireRuntime extends Runtime {
  requireModuleOrMock(from, moduleName) {
    const mockedBinding = fsBinding._mockedBinding;
    if (!mockedBinding) {
      return super.requireModuleOrMock(from, moduleName);
    }

    delete fsBinding._mockedBinding;
    try {
      return super.requireModuleOrMock(from, moduleName);
    } finally {
      fsBinding._mockedBinding = mockedBinding;
    }
  }

  _execModule(localModule, options, moduleRegistry, from, moduleName) {
    const dispatcher =
      this._moduleRegistry.get(REACT_PATH)?.exports
        ?.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?.ReactCurrentDispatcher;
    const current = dispatcher?.current;
    if (!current) {
      return super._execModule(localModule, options, moduleRegistry, from, moduleName);
    }

    dispatcher.current = null;
    try {
      return super._execModule(localModule, options, moduleRegistry, from, moduleName);
    } finally {
      dispatcher.current = current;
    }
  }
}

module.exports = LazyRequireRuntime;

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Jest runtime used with KBN_JEST_LAZY_REQUIRE. A lazily required module can first load while
 * React renders a component. Module code is not part of that render, but React would count hooks
 * it calls (styled-components calls `useRef()` when a styled component is created, to detect
 * creation inside a render) as hooks of the rendering component. This runtime hides React's
 * current dispatcher while a module executes, so module code behaves as it does at import time.
 *
 * Plain JavaScript because Jest requires it in its workers without a transform.
 */

const { default: Runtime } = require('jest-runtime');

const REACT_PATH = require.resolve('react');

class LazyRequireRuntime extends Runtime {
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

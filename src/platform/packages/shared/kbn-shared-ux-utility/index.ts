/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { Fallback } from './src/fallback';
export {
  getClosestLink,
  getLinkClickProps,
  hasActiveModifierKey,
  type LinkClickProps,
} from './src/utils';
export { withSuspense, type WithSuspenseExtendedDeps } from './src/with_suspense';
export { dynamic, type DynamicOptions } from './src/dynamic';
export { isMac, isWindows, isLinux, getPlatform, type Platform } from './src/browser';
export { useKeyboardShortcut, type KeyboardShortcut } from './src/browser';
export {
  useCreateStore,
  applyStoreDerivatives,
  type ActionsFromReducers,
  type ReducersMap,
  type StoreReducer,
  type StoreDerivative,
  type CreateStoreProps,
} from './src/store';

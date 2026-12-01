/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Importing this file registers the `jest.mock()` calls of every shared logic mock, even when a
// test does not read the mock values, so these modules are re-exported with `export *`, which
// loads them with this file.
export * from './kibana_logic.mock';
export * from './licensing_logic.mock';
export * from './http_logic.mock';
export * from './telemetry_logic.mock';
export * from './flash_messages_logic.mock';
export * from './hooks.mock';

export { LogicMounter } from './logic_mounter.test_helper';

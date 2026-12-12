/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const UNCATEGORIZED_MODULE_ID = '[uncategorized]';

// Changes here skip affected-package filtering for Jest (full run).
// Keep narrow: global test harness, transforms, CI selection.
export const CRITICAL_FILES_JEST_UNIT_TESTS = [
  'scripts/jest.js',
  'scripts/jest_all.js',
  'scripts/moon_jest.js',
  'scripts/moon_test_configs.js',
  'packages/kbn-moon/src/test_config_selection.ts',
  '.moon/tasks/jest-unit-tests.yml',
  'package.json',
  'pnpm-lock.yaml',
  'tsconfig.json',
  '.nvmrc',
  'src/setup_node_env/**/*',
  'packages/kbn-babel-preset/**/*',
  'src/platform/packages/shared/kbn-repo-info/**/*',
  'src/platform/packages/shared/kbn-test/**/*',
  'src/platform/packages/private/kbn-scout-reporting/src/reporting/jest/**/*',
  'src/platform/packages/shared/react/kibana_mount/test_helpers/react_mount_serializer.ts',
  'src/platform/packages/private/kbn-jest-serializers/**/*',
  '.buildkite/pipeline-utils/affected-packages/**/*.{ts,js,sh}',
  '.buildkite/pipeline-utils/ci-stats/**/*.{ts,js}',
];

export const CRITICAL_FILES_JEST_INTEGRATION_TESTS = [
  'scripts/jest_integration.js',
  'scripts/jest_all.js',
  'scripts/moon_test_configs.js',
  'packages/kbn-moon/src/test_config_selection.ts',
  '.moon/tasks/jest-integration-tests.yml',
  'package.json',
  'pnpm-lock.yaml',
  'tsconfig.json',
  '.nvmrc',
  'src/setup_node_env/**/*',
  'packages/kbn-babel-preset/**/*',
  'src/platform/packages/shared/kbn-repo-info/**/*',
  'src/platform/packages/shared/kbn-test/**/*',
  'src/platform/packages/private/kbn-scout-reporting/src/reporting/jest/**/*',
  'src/platform/packages/shared/react/kibana_mount/test_helpers/react_mount_serializer.ts',
  '.buildkite/pipeline-utils/affected-packages/**/*.{ts,js,sh}',
  '.buildkite/pipeline-utils/ci-stats/**/*.{ts,js}',
];

// Integration configs that snapshot a global registry (rule-type params, connector types, task
// types, encrypted saved object types, config keys exposed to the browser) fed by downstream plugins.
// Those publishers sit upstream of these configs, so includeDownstream never marks them affected —
// they must run regardless of the graph. Keep tiny.
export const ALWAYS_RUN_JEST_INTEGRATION_CONFIGS = [
  'x-pack/platform/plugins/shared/alerting/server/integration_tests/registry_checks/jest.integration.config.js',
  'x-pack/platform/plugins/shared/actions/server/integration_tests/registry_checks/jest.integration.config.js',
  'x-pack/platform/plugins/shared/task_manager/server/integration_tests/registry_checks/jest.integration.config.js',
  'x-pack/platform/plugins/shared/encrypted_saved_objects/jest.integration.config.js',
  'src/core/packages/core/server/integration_tests/exposed_config_keys/jest.integration.config.js',
];

// Changes here skip affected-package filtering for Vitest (full run).
export const CRITICAL_FILES_VITEST_UNIT_TESTS = [
  'scripts/vitest.js',
  'scripts/vitest_all.js',
  'scripts/moon_vitest.js',
  'scripts/moon_test_configs.js',
  'packages/kbn-moon/src/test_config_selection.ts',
  '.moon/tasks/vitest-unit-tests.yml',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.json',
  '.nvmrc',
  'src/setup_node_env/**/*',
  'src/platform/packages/shared/kbn-vitest/**/*',
  'src/platform/packages/private/kbn-scout-reporting/src/reporting/vitest/**/*',
];

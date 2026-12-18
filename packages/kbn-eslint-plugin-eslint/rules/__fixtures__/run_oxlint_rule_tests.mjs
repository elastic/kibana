/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const { RuleTester: OxlintRuleTester } = await import('oxlint/plugins-dev');
const { createRequire } = await import('node:module');

const require = createRequire(import.meta.url);
const eslint = require('eslint');
const oxlintPlugin = require('../../oxlint_plugin');
const legacyPluginPath = require.resolve('../..');
require.cache[legacyPluginPath] = { exports: oxlintPlugin };

class RuleTester extends OxlintRuleTester {
  constructor(config = {}) {
    const isTypeScript = String(config.parser).includes('@typescript-eslint/parser');
    const isJsx = Boolean(config.parserOptions?.ecmaFeatures?.jsx);
    super({
      eslintCompat: true,
      languageOptions: {
        sourceType: config.parserOptions?.sourceType ?? 'module',
        parserOptions: { lang: (isTypeScript ? 'ts' : 'js') + (isJsx ? 'x' : '') },
      },
    });
  }
}

RuleTester.describe = (_, fn) => fn();
RuleTester.it = (_, fn) => fn();
eslint.RuleTester = RuleTester;

// Jest globals used by the test files. `jest.mock` is not hoisted outside Jest, so the factory
// seeds the module cache; the rules load mocked modules lazily, after the test file calls it.
Object.assign(global, {
  describe: (_, fn) => fn(),
  it: (_, fn) => fn(),
  expect: require('expect').expect,
  jest: {
    mock: (moduleName, factory) => {
      require.cache[require.resolve(moduleName)] = { exports: factory(), loaded: true };
    },
  },
});

const parityTests = {
  'disallow-license-headers': () => require('../disallow_license_headers.test.js'),
  'require-license-header': () => require('../require_license_header.test.js'),
  deployment_agnostic_test_context: () => require('../deployment_agnostic_test_context.test.js'),
  module_migration: () => require('../module_migration.test.js'),
  no_async_foreach: () => require('../no_async_foreach.test.js'),
  no_async_promise_body: () => require('../no_async_promise_body.test.js'),
  no_abort_signal_timeout: () => require('../no_abort_signal_timeout.test.js'),
  no_uncleared_race_timeout: () => require('../no_uncleared_race_timeout.test.js'),
  no_browser_imports_in_server: () => require('../no_browser_imports_in_server.test.js'),
  no_conditional_saved_object_type_registration: () =>
    require('../no_conditional_saved_object_type_registration.test.js'),
  no_constructor_args_in_property_initializers: () =>
    require('../no_constructor_args_in_property_initializers.test.js'),
  no_deprecated_imports: () => require('../no_deprecated_imports.test.js'),
  no_dynamic_liquidjs_imports: () => require('../no_dynamic_liquidjs_imports.test.js'),
  no_export_all: () => require('../no_export_all.test.js'),
  no_kibana_request_literal: () => require('../no_kibana_request_literal.test.js'),
  no_feature_flag_snapshot: () => require('../no_feature_flag_snapshot.test.js'),
  no_npx_playwright: () => require('../no_npx_playwright.test.js'),
  no_sync_import_from_plugin: () => require('../no_sync_import_from_plugin.test.js'),
  no_redundant_link_navigation: () => require('../no_redundant_link_navigation.test.js'),
  no_this_in_property_initializers: () => require('../no_this_in_property_initializers.test.js'),
  no_trailing_import_slash: () => require('../no_trailing_import_slash.test.js'),
  no_unsafe_console: () => require('../no_unsafe_console.test.js'),
  no_unsafe_dynamic_http_path: () => require('../no_unsafe_dynamic_http_path.test.js'),
  no_unsafe_hash: () => require('../no_unsafe_hash.test.js'),
  no_viz_naming: () => require('../no_viz_naming.test.js'),
  no_wrapped_error_in_logger: () => require('../no_wrapped_error_in_logger.test.js'),
  require_include_in_check_a11y: () => require('../require_include_in_check_a11y.test.js'),
  require_kbn_fs: () => require('../require_kbn_fs.test.js'),
  require_lazy_zod_schema: () => require('../require_lazy_zod_schema.test.js'),
  require_kibana_feature_privileges_naming: () =>
    require('../require_kibana_feature_privileges_naming.test.js'),
  scout_expect_import: () => require('../scout_expect_import.test.js'),
  scout_max_one_describe: () => require('../scout_max_one_describe.test.js'),
  scout_no_at_in_test_titles: () => require('../scout_no_at_in_test_titles.test.js'),
  scout_no_core_settings_in_space_test: () =>
    require('../scout_no_core_settings_in_space_test.test.js'),
  scout_no_cross_boundary_imports: () => require('../scout_no_cross_boundary_imports.test.js'),
  scout_no_deprecated_tags: () => require('../scout_no_deprecated_tags.test.js'),
  scout_no_describe_configure: () => require('../scout_no_describe_configure.test.js'),
  scout_no_es_archiver_in_parallel_tests: () =>
    require('../scout_no_es_archiver_in_parallel_tests.test.js'),
  scout_no_locators: () => require('../scout_no_locators.test.js'),
  scout_no_promise_all_with_playwright_apis: () =>
    require('../scout_no_promise_all_with_playwright_apis.test.js'),
  scout_no_raw_eui_selectors: () => require('../scout_no_raw_eui_selectors.test.js'),
  scout_no_raw_locators: () => require('../scout_no_raw_locators.test.js'),
  scout_prefer_both_arch_tags: () => require('../scout_prefer_both_arch_tags.test.js'),
  scout_require_tags: () => require('../scout_require_tags.test.js'),
  scout_require_api_client_in_api_test: () =>
    require('../scout_require_api_client_in_api_test.test.js'),
  scout_require_global_setup_hook_in_parallel_tests: () =>
    require('../scout_require_global_setup_hook_in_parallel_tests.test.js'),
  scout_test_file_naming: () => require('../scout_test_file_naming.test.js'),
  security_imports_restriction: () => require('../security_imports_restriction.test.js'),
  prefer_core_hotkeys: () => require('../prefer_core_hotkeys.test.js'),
  hotkeys_imports_restriction: () => require('../hotkeys_imports_restriction.test.js'),
};

// Rules that alias an existing ESLint `create` rule instead of being reimplemented with `createOnce`.
// Oxlint runs them through its ESLint-compatible API, which re-runs `create` for every file.
const CREATE_API_RULES = new Set([
  'no_browser_imports_in_server',
  'no_deprecated_imports',
  'hotkeys_imports_restriction',
  'security_imports_restriction',
]);

for (const [ruleName, rule] of Object.entries(oxlintPlugin.rules)) {
  const api = CREATE_API_RULES.has(ruleName) ? 'create' : 'createOnce';
  if (typeof rule[api] !== 'function') {
    throw new Error(`Oxlint plugin rule '${ruleName}' must use ${api}.`);
  }

  const runParityTest = parityTests[ruleName];
  if (!runParityTest) {
    throw new Error(`Oxlint plugin rule '${ruleName}' has no parity test.`);
  }

  runParityTest();
}

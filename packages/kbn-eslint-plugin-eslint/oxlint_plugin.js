/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const { eslintCompatPlugin } = require('@oxlint/plugins');

module.exports = eslintCompatPlugin({
  meta: { name: '@kbn/eslint' },
  rules: {
    'require-license-header': require('./rules/require_license_header'),
    'disallow-license-headers': require('./rules/disallow_license_headers'),
    module_migration: require('./rules/module_migration'),
    no_export_all: require('./rules/no_export_all'),
    no_async_promise_body: require('./rules/no_async_promise_body'),
    no_abort_signal_timeout: require('./rules/no_abort_signal_timeout'),
    no_uncleared_race_timeout: require('./rules/no_uncleared_race_timeout'),
    no_async_foreach: require('./rules/no_async_foreach'),
    no_kibana_request_literal: require('./rules/no_kibana_request_literal'),
    no_trailing_import_slash: require('./rules/no_trailing_import_slash'),
    no_constructor_args_in_property_initializers: require('./rules/no_constructor_args_in_property_initializers'),
    no_this_in_property_initializers: require('./rules/no_this_in_property_initializers'),
    no_conditional_saved_object_type_registration: require('./rules/no_conditional_saved_object_type_registration'),
    no_unsafe_console: require('./rules/no_unsafe_console'),
    prefer_core_hotkeys: require('./rules/prefer_core_hotkeys'),
    hotkeys_imports_restriction: require('./rules/hotkeys_imports_restriction'),
    no_unsafe_hash: require('./rules/no_unsafe_hash'),
    no_npx_playwright: require('./rules/no_npx_playwright'),
    no_deprecated_imports: require('./rules/no_deprecated_imports'),
    no_feature_flag_snapshot: require('./rules/no_feature_flag_snapshot'),
    no_unsafe_dynamic_http_path: require('./rules/no_unsafe_dynamic_http_path'),
    no_wrapped_error_in_logger: require('./rules/no_wrapped_error_in_logger'),
    require_kibana_feature_privileges_naming: require('./rules/require_kibana_feature_privileges_naming'),
    deployment_agnostic_test_context: require('./rules/deployment_agnostic_test_context'),
    no_sync_import_from_plugin: require('./rules/no_sync_import_from_plugin'),
    no_redundant_link_navigation: require('./rules/no_redundant_link_navigation'),
    no_viz_naming: require('./rules/no_viz_naming'),
    scout_no_describe_configure: require('./rules/scout_no_describe_configure'),
    scout_prefer_both_arch_tags: require('./rules/scout_prefer_both_arch_tags'),
    scout_require_tags: require('./rules/scout_require_tags'),
    scout_max_one_describe: require('./rules/scout_max_one_describe'),
    scout_test_file_naming: require('./rules/scout_test_file_naming'),
    scout_require_api_client_in_api_test: require('./rules/scout_require_api_client_in_api_test'),
    scout_require_global_setup_hook_in_parallel_tests: require('./rules/scout_require_global_setup_hook_in_parallel_tests'),
    scout_no_es_archiver_in_parallel_tests: require('./rules/scout_no_es_archiver_in_parallel_tests'),
    scout_no_core_settings_in_space_test: require('./rules/scout_no_core_settings_in_space_test'),
    scout_no_deprecated_tags: require('./rules/scout_no_deprecated_tags'),
    scout_expect_import: require('./rules/scout_expect_import'),
    scout_no_cross_boundary_imports: require('./rules/scout_no_cross_boundary_imports'),
    scout_no_at_in_test_titles: require('./rules/scout_no_at_in_test_titles'),
    scout_no_locators: require('./rules/scout_no_locators'),
    scout_no_raw_locators: require('./rules/scout_no_raw_locators'),
    scout_no_raw_eui_selectors: require('./rules/scout_no_raw_eui_selectors'),
    scout_no_promise_all_with_playwright_apis: require('./rules/scout_no_promise_all_with_playwright_apis'),
    security_imports_restriction: require('./rules/security_imports_restriction'),
    no_dynamic_liquidjs_imports: require('./rules/no_dynamic_liquidjs_imports'),
    no_browser_imports_in_server: require('./rules/no_browser_imports_in_server'),
    require_include_in_check_a11y: require('./rules/require_include_in_check_a11y'),
    require_kbn_fs: require('./rules/require_kbn_fs'),
    require_lazy_zod_schema: require('./rules/require_lazy_zod_schema'),
  },
});

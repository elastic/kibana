/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DummyRuleMap, OxlintOverride } from 'oxlint';

import { featureFlagSnapshotAllowlist } from './feature_flag_snapshot_allowlist.mts';
import { moduleMigrationRule } from './module_migration.mts';

const HOOK_FORM_LIB_DEPRECATION =
  '`hook_form_lib` is deprecated and will no longer be supported. Consider using `react-hook-form` for new and existing forms.';

const TABLE_LIST_VIEW_DEPRECATION =
  'TableListView components are deprecated. Use Content List from `@kbn/content-list` for new listings.';

export const kibanaRules: DummyRuleMap = {
  '@kbn/eslint/no_async_promise_body': 'error',
  '@kbn/eslint/no_abort_signal_timeout': 'error',
  '@kbn/eslint/no_uncleared_race_timeout': 'error',
  '@kbn/eslint/no_async_foreach': 'error',
  '@kbn/eslint/require_kibana_feature_privileges_naming': 'warn',
  '@kbn/eslint/no_trailing_import_slash': 'error',
  '@kbn/eslint/no_constructor_args_in_property_initializers': 'error',
  '@kbn/eslint/no_this_in_property_initializers': 'error',
  '@kbn/eslint/no_conditional_saved_object_type_registration': 'error',
  '@kbn/eslint/no_unsafe_console': 'error',
  '@kbn/eslint/no_unsafe_hash': 'error',
  '@kbn/eslint/no_unsafe_dynamic_http_path': 'warn',
  '@kbn/eslint/no_wrapped_error_in_logger': 'error',
  '@kbn/eslint/no_npx_playwright': 'error',
  '@kbn/eslint/no_redundant_link_navigation': 'warn',
  '@kbn/eslint/no_feature_flag_snapshot': [
    'error',
    {
      allow: featureFlagSnapshotAllowlist,
    },
  ],
  '@kbn/eslint/module_migration': moduleMigrationRule,
  '@kbn/disable/no_protected_eslint_disable': 'error',
  '@kbn/disable/no_naked_eslint_disable': 'error',
};

export const kibanaOverrides: OxlintOverride[] = [
  {
    files: ['**/*.{js,mjs,ts,tsx}'],
    rules: {
      // A separate rule, so these stay warnings next to the error-level `no-restricted-imports`.
      '@kbn/eslint/no_deprecated_imports': [
        'warn',
        {
          paths: [
            {
              name: 'enzyme',
              message:
                'Enzyme is deprecated and no longer maintained. Please use @testing-library/react instead.',
            },
            {
              name: '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib',
              message: HOOK_FORM_LIB_DEPRECATION,
            },
            {
              name: '@kbn/content-management-table-list-view',
              importNames: ['TableListView'],
              message: TABLE_LIST_VIEW_DEPRECATION,
            },
            {
              name: '@kbn/content-management-table-list-view-table',
              importNames: ['TableListViewTable', 'TableListViewProvider', 'TableListViewKibanaProvider'],
              message: TABLE_LIST_VIEW_DEPRECATION,
            },
            {
              name: '@kbn/content-management-tabbed-table-list-view',
              importNames: ['TabbedTableListView'],
              message: TABLE_LIST_VIEW_DEPRECATION,
            },
          ],
          patterns: [
            {
              group: ['@kbn/es-ui-shared-plugin/static/forms/hook_form_lib/**'],
              message: HOOK_FORM_LIB_DEPRECATION,
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      'src/platform/plugins/shared/**/*.ts',
      'x-pack/solutions/**/*.ts',
      'x-pack/plugins/**/*.ts',
      'x-pack/platform/plugins/shared/**/*.ts',
    ],
    excludeFiles: [
      '**/*.{test,spec}.ts',
      '**/*.test.ts',
      '**/test/**',
      '**/tests/**',
      '**/__tests__/**',
      '**/scripts/**',
      '**/e2e/**',
      '**/cypress/**',
      '**/ftr_e2e/**',
      '**/.storybook/**',
      '**/json_schemas/**',
      'src/platform/plugins/shared/telemetry/**',
      'x-pack/solutions/security/packages/test-api-clients/**',
      'x-pack/solutions/security/packages/kbn-alert-triage-eval-runner/**',
      'x-pack/solutions/security/packages/kbn-alert-triage-testbed/**',
      'x-pack/solutions/security/packages/kbn-alert-triage-worker-replay/**',
      'x-pack/solutions/security/packages/kbn-alertzero-perf/**',
      'x-pack/solutions/security/packages/kbn-security-evals-matrix/**',
      'x-pack/solutions/security/packages/kbn-test-suites-xpack-security-endpoint/**',
      'x-pack/platform/plugins/shared/automatic_import/**',
    ],
    rules: {
      '@kbn/eslint/require_kbn_fs': [
        'error',
        {
          restrictedMethods: [
            'writeFile',
            'writeFileSync',
            'createWriteStream',
            'appendFile',
            'appendFileSync',
          ],
          disallowedMessage:
            'Use `@kbn/fs` for file write operations instead of direct `fs` in production code',
        },
      ],
    },
  },
  {
    files: [
      'x-pack/platform/test/api_integration_deployment_agnostic/apis/**/*.{js,ts}',
      'x-pack/platform/test/api_integration_deployment_agnostic/services/**/*.{js,ts}',
      'x-pack/solutions/**/test/api_integration_deployment_agnostic/apis/**/*.{js,ts}',
      'x-pack/solutions/**/test/api_integration_deployment_agnostic/services/**/*.{js,ts}',
    ],
    rules: {
      '@kbn/eslint/deployment_agnostic_test_context': 'error',
    },
  },
  {
    files: [
      'src/platform/plugins/private/event_annotation/**/*',
      'src/platform/plugins/private/event_annotation_listing/**/*',
      'src/platform/plugins/private/vis_default_editor/**/*',
      'src/platform/plugins/private/vis_types/**/*',
      'src/platform/plugins/shared/chart_expressions/**/*',
      'src/platform/plugins/shared/charts/**/*',
      'src/platform/plugins/shared/expressions/**/*',
      'src/platform/plugins/shared/vis_types/**/*',
      'src/platform/plugins/shared/visualization_listing/**/*',
      'src/platform/plugins/shared/visualizations/**/*',
      'x-pack/platform/plugins/shared/lens/**/*',
      'x-pack/platform/plugins/private/graph/**/*',
      'src/platform/packages/private/kbn-lens-formula-docs/**/*',
      'src/platform/packages/shared/kbn-lens-common/**/*',
      'src/platform/packages/shared/kbn-lens-common-2/**/*',
      'src/platform/packages/shared/kbn-coloring/**/*',
      'src/platform/packages/shared/kbn-coloring-components/**/*',
      'src/platform/packages/shared/kbn-chart-icons/**/*',
      'src/platform/packages/shared/kbn-event-annotation-common/**/*',
      'src/platform/packages/shared/kbn-event-annotation-components/**/*',
    ],
    rules: {
      '@kbn/eslint/no_viz_naming': 'error',
    },
  },
  {
    files: [
      'src/platform/plugins/**/server/index.ts',
      'x-pack/platform/plugins/**/server/index.ts',
      'x-pack/solutions/**/plugins/**/server/index.ts',
      'examples/**/server/index.ts',
      'packages/kbn-mock-idp-plugin/server/index.ts',
    ],
    excludeFiles: ['**/test/**'],
    rules: {
      '@kbn/eslint/no_sync_import_from_plugin': 'error',
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    excludeFiles: [
      '**/*.test.{ts,tsx}',
      '**/*.mock.{ts,tsx}',
      '**/*.stories.{ts,tsx}',
      '**/__tests__/**',
      '**/__mocks__/**',
      '**/__fixtures__/**',
      '**/__snapshots__/**',
      '**/test/**',
      '**/tests/**',
      '**/scripts/**',
      '**/cypress/**',
      '**/e2e/**',
      '**/ftr_e2e/**',
      '**/.storybook/**',
      'src/platform/packages/shared/kbn-zod/**',
    ],
    rules: {
      '@kbn/eslint/require_lazy_zod_schema': 'error',
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    excludeFiles: [
      '**/*.test.{ts,tsx}',
      '**/*.test_helpers.{ts,tsx}',
      '**/*.spec.{ts,tsx}',
      '**/*.mock.{ts,tsx}',
      '**/*.mocks.{ts,tsx}',
      '**/*.stories.{ts,tsx}',
      '**/__tests__/**',
      '**/__mocks__/**',
      '**/__fixtures__/**',
      '**/integration_tests/**',
      '**/test/**',
      '**/tests/**',
      '**/test_utils/**',
      '**/*test_utils.{ts,tsx}',
      '**/test_fixtures.{ts,tsx}',
      '**/mocks/**',
      '**/scripts/**',
      '**/cypress/**',
      '**/e2e/**',
      '**/ftr_e2e/**',
      '**/.storybook/**',
    ],
    rules: {
      '@kbn/eslint/no_kibana_request_literal': 'error',
    },
  },
  {
    // Plugin and core index files must list the APIs they expose instead of using `export *`.
    files: [
      'src/core/{server,public,common}/index.ts',
      'src/platform/plugins/**/{server,public,common}/index.ts',
      'x-pack/platform/plugins/**/{server,public,common}/index.ts',
      'x-pack/solutions/*/plugins/**/{server,public,common}/index.ts',
    ],
    rules: {
      '@kbn/eslint/no_export_all': 'error',
    },
  },
  {
    // Browser-only UI libraries must not load in the Kibana server process: a
    // single value import of the @elastic/eui barrel pulls 1,100+ modules of
    // React components into Node.js. Type-only imports are allowed (erased at
    // runtime); pure color/token values are available from
    // @elastic/eui-theme-common and @elastic/eui-theme-borealis.
    files: [
      'src/**/server/**/*.{ts,tsx}',
      'x-pack/**/server/**/*.{ts,tsx}',
      'packages/**/server/**/*.{ts,tsx}',
      'examples/**/server/**/*.{ts,tsx}',
    ],
    excludeFiles: [
      '**/*.{test,spec,stories}.{ts,tsx}',
      '**/test/**',
      '**/tests/**',
      '**/integration_tests/**',
      '**/__tests__/**',
      '**/__mocks__/**',
      '**/__fixtures__/**',
      '**/mocks/**',
      '**/test_helpers/**',
      '**/scripts/**',
    ],
    rules: {
      '@kbn/eslint/no_browser_imports_in_server': [
        'error',
        {
          patterns: [
            {
              group: [
                '@elastic/eui',
                '@elastic/eui/**',
                'react',
                'react-dom',
                'react-dom/**',
                'react-intl',
                'react-use',
                'react-use/**',
                'react-redux',
                'redux',
                '@reduxjs/toolkit',
                '@reduxjs/toolkit/**',
                '@emotion/react',
                '@emotion/css',
                '@emotion/styled',
                'refractor',
                'refractor/**',
                'prismjs',
                'prismjs/**',
                '@elastic/apm-rum',
                '@elastic/apm-rum-core',
                '@kbn/i18n-react',
              ],
              allowTypeImports: true,
              message:
                'Browser-only UI libraries must not load in the Kibana server process. ' +
                'Use type-only imports, pure modules (e.g. @elastic/eui-theme-common for color palettes), ' +
                'or move the UI code to public/.',
            },
          ],
        },
      ],
    },
  },
];

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { REPO_ROOT } from '@kbn/repo-info';
import type { OxlintOverride } from 'oxlint';

import { RESTRICTED_GLOBALS } from './javascript.mts';

/**
 * Overrides moved from the root `.eslintrc.js`, in the same order. Comments are the ones on the
 * ESLint overrides. `plugin:`/`eslint:recommended` presets are expanded to the rules they enable.
 */
export const teamOverrides: OxlintOverride[] = [
  /**
   * Temporarily disable some react rules for specific plugins, remove in separate PRs
   */
  {
    files: ['src/platform/plugins/shared/kibana_react/**/*.{js,mjs,ts,tsx}'],
    rules: {
      'react-hooks/rules-of-hooks': 'off',
      'react-hooks/exhaustive-deps': 'off',
    },
  },
  {
    files: [
      'src/platform/packages/shared/kbn-kibana-utils-browser/**/*.{js,mjs,ts,tsx}',
      'src/platform/plugins/shared/kibana_utils/**/*.{js,mjs,ts,tsx}',
    ],
    rules: { 'react-hooks/exhaustive-deps': 'off' },
  },
  /**
   * Files that run BEFORE node version check
   */
  {
    files: ['scripts/**/*.js', 'src/setup_node_env/**/*.js'],
    rules: {
      '@kbn/compat/eslint-no-restricted-syntax': [
        'error',
        'ImportDeclaration',
        'ExportNamedDeclaration',
        'ExportDefaultDeclaration',
        'ExportAllDeclaration',
        'ArrowFunctionExpression',
        'AwaitExpression',
        'ClassDeclaration',
        'RestElement',
        'SpreadElement',
        'YieldExpression',
        'VariableDeclaration[kind="const"]',
        'VariableDeclaration[kind="let"]',
        'VariableDeclarator[id.type="ArrayPattern"]',
        'VariableDeclarator[id.type="ObjectPattern"]',
      ],
      'prefer-object-spread': 'off',
      'no-var': 'off',
      'prefer-const': 'off',
      'prefer-destructuring': 'off',
    },
  },
  /**
   * Files that run in the browser with only node-level transpilation
   */
  {
    files: [
      'src/platform/packages/shared/kbn-ftr-common-functional-ui-services/services/web_element_wrapper/scroll_into_view_if_necessary.js',
      '**/browser_exec_scripts/**/*.js',
    ],
    rules: {
      '@kbn/compat/eslint-no-restricted-syntax': [
        'error',
        'ArrowFunctionExpression',
        'AwaitExpression',
        'ClassDeclaration',
        'ImportDeclaration',
        'RestElement',
        'SpreadElement',
        'YieldExpression',
        'VariableDeclaration[kind="const"]',
        'VariableDeclaration[kind="let"]',
        'VariableDeclarator[id.type="ArrayPattern"]',
        'VariableDeclarator[id.type="ObjectPattern"]',
      ],
      'prefer-object-spread': 'off',
      'no-var': 'off',
      'prefer-const': 'off',
      'prefer-destructuring': 'off',
    },
  },
  /**
   * Files that run AFTER node version check
   * and are not also transpiled with babel
   */
  {
    files: [
      'packages/kbn-eslint-plugin-eslint/**/*',
      'x-pack/gulpfile.js',
      'x-pack/scripts/*.js',
      '**/jest.config.js',
    ],
    excludeFiles: ['**/integration_tests/**/*'],
    rules: {
      'prefer-object-spread': 'off',
      '@kbn/compat/eslint-no-restricted-syntax': [
        'error',
        'ImportDeclaration',
        'ExportNamedDeclaration',
        'ExportDefaultDeclaration',
        'ExportAllDeclaration',
      ],
    },
  },
  /**
   * Harden specific rules
   */
  {
    files: ['**/*.{js,mjs,ts,tsx}'],
    rules: {
      '@kbn/compat/eslint-no-restricted-modules': [
        'error',
        { name: 'lodash.set', message: 'Please use @kbn/safer-lodash-set instead' },
        { name: 'lodash.setwith', message: 'Please use @kbn/safer-lodash-set instead' },
        {
          name: 'lodash.template',
          message: 'lodash.template is unsafe, and not compatible with our content security policy.',
        },
        { name: 'lodash/set', message: 'Please use @kbn/safer-lodash-set/set instead' },
        { name: 'lodash/setWith', message: 'Please use @kbn/safer-lodash-set/setWith instead' },
        { name: 'lodash/fp/set', message: 'Please use @kbn/safer-lodash-set/fp/set instead' },
        {
          name: 'lodash/fp/setWith',
          message: 'Please use @kbn/safer-lodash-set/fp/setWith instead',
        },
        { name: 'lodash/fp/assoc', message: 'Please use @kbn/safer-lodash-set/fp/assoc instead' },
        {
          name: 'lodash/fp/assocPath',
          message: 'Please use @kbn/safer-lodash-set/fp/assocPath instead',
        },
        {
          name: 'lodash/fp/template',
          message: 'lodash.template is unsafe, and not compatible with our content security policy.',
        },
        {
          name: 'lodash/template',
          message: 'lodash.template is unsafe, and not compatible with our content security policy.',
        },
      ],
    },
  },
  {
    // This file is the security control that hardens lodash.template, so it must load the
    // otherwise-restricted lodash template modules in order to wrap them with safe proxies.
    files: ['src/setup_node_env/harden/index.js'],
    rules: { '@kbn/compat/eslint-no-restricted-modules': 'off' },
  },
  /**
   * Jest specific rules
   */
  { files: ['**/*.test.{js,mjs,ts,tsx}'], rules: { 'jest/valid-describe-callback': 'error' } },
  {
    files: ['**/*.{js,mjs,ts,tsx}'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'lodash', property: 'set', message: 'Please use @kbn/safer-lodash-set instead' },
        { object: '_', property: 'set', message: 'Please use @kbn/safer-lodash-set instead' },
        {
          object: 'lodash',
          property: 'setWith',
          message: 'Please use @kbn/safer-lodash-set instead',
        },
        { object: '_', property: 'setWith', message: 'Please use @kbn/safer-lodash-set instead' },
        {
          object: 'lodash',
          property: 'assoc',
          message: 'Please use @kbn/safer-lodash-set instead',
        },
        { object: '_', property: 'assoc', message: 'Please use @kbn/safer-lodash-set instead' },
        {
          object: 'lodash',
          property: 'assocPath',
          message: 'Please use @kbn/safer-lodash-set instead',
        },
        { object: '_', property: 'assocPath', message: 'Please use @kbn/safer-lodash-set instead' },
        {
          object: 'lodash',
          property: 'template',
          message:
            'lodash.template is unsafe, and not compatible with our content security policy.',
        },
        {
          object: '_',
          property: 'template',
          message:
            'lodash.template is unsafe, and not compatible with our content security policy.',
        },
      ],
    },
  },
  /**
   * APM, UX and Observability overrides
   */
  {
    files: [
      'x-pack/solutions/observability/plugins/apm/**/*.{js,mjs,ts,tsx}',
      'x-pack/solutions/observability/plugins/observability/**/*.{js,mjs,ts,tsx}',
      'x-pack/solutions/observability/plugins/exploratory_view/**/*.{js,mjs,ts,tsx}',
      'x-pack/solutions/observability/plugins/ux/**/*.{js,mjs,ts,tsx}',
      'x-pack/solutions/observability/plugins/slo/**/*.{js,mjs,ts,tsx}',
      'x-pack/solutions/observability/packages/**/*.{js,mjs,ts,tsx}',
    ],
    rules: {
      'no-console': ['warn', { allow: ['error'] }],
      'react-hooks/rules-of-hooks': 'error',
    },
  },
  {
    files: ['x-pack/solutions/observability/plugins/apm/server/**/route.ts'],
    rules: {
      '@typescript-eslint/explicit-function-return-type': [
        'error',
        { allowTypedFunctionExpressions: false },
      ],
    },
  },
  {
    files: [
      'x-pack/platform/plugins/shared/observability_solution/**/*.{ts,tsx}',
      'x-pack/solutions/observability/plugins/**/*.{ts,tsx}',
      'x-pack/platform/plugins/shared/{streams,streams_app}/**/*.{ts,tsx}',
      'x-pack/solutions/observability/packages/**/*.{ts,tsx}',
    ],
    rules: {
      'react-hooks/exhaustive-deps': [
        'error',
        {
          additionalHooks:
            '^(useUrl|useAbortableAsync|useMemoWithAbortSignal|useFetcher|useProgressiveFetcher|useBreadcrumb|useAsync|useTimeRangeAsync|useAutoAbortedHttpClient|use.*Fetch)$',
        },
      ],
    },
  },
  /**
   * Fleet overrides
   */
  {
    files: ['x-pack/platform/plugins/shared/fleet/**/*.{js,mjs,ts,tsx}'],
    rules: {
      '@kbn/compat/import-order': [
        'warn',
        {
          groups: ['builtin', 'external', 'internal', 'parent'],
          'newlines-between': 'always-and-inside-groups',
        },
      ],
    },
  },
  /**
   * Security Solution overrides. These rules below are maintained and owned by
   * the people within the security-detection-engine team. Please see ping them
   * or check with them if you are encountering issues, have suggestions, or would
   * like to add, change, or remove any particular rule. Linters, Typescript, and rules
   * evolve and change over time just like coding styles, so please do not hesitate to
   * reach out.
   */
  {
    files: [
      'x-pack/solutions/security/plugins/ecs_data_quality_dashboard/**/*.{ts,tsx}',
      'x-pack/solutions/security/plugins/elastic_assistant/**/*.{ts,tsx}',
      'x-pack/platform/plugins/shared/automatic_import/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-elastic-assistant/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-elastic-assistant-common/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-langchain/**/*.{ts,tsx}',
      'x-pack/solutions/security/packages/**/*.{ts,tsx}',
      'x-pack/solutions/security/plugins/security_solution/**/*.{ts,tsx}',
      'x-pack/solutions/security/plugins/security_solution_ess/**/*.{ts,tsx}',
      'x-pack/solutions/security/plugins/security_solution_serverless/**/*.{ts,tsx}',
      'x-pack/solutions/security/plugins/timelines/**/*.{ts,tsx}',
      'x-pack/platform/plugins/shared/cases/**/*.{ts,tsx}',
      'src/platform/packages/shared/kbn-cell-actions/**/*.{js,mjs,ts,tsx}',
    ],
    excludeFiles: [
      'x-pack/solutions/security/plugins/ecs_data_quality_dashboard/**/*.{test,mock,test_helper}.{ts,tsx}',
      'x-pack/solutions/security/plugins/elastic_assistant/**/*.{test,mock,test_helper}.{ts,tsx}',
      'x-pack/platform/plugins/shared/automatic_import/**/*.{test,mock,test_helper}.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-elastic-assistant/**/*.{test,mock,test_helper}.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-elastic-assistant-common/**/*.{test,mock,test_helper}.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-langchain/**/*.{test,mock,test_helper}.{ts,tsx}',
      'x-pack/solutions/security/packages/**/*.{test,mock,test_helper}.{ts,tsx}',
      'x-pack/solutions/security/packages/kbn-test-suites-xpack-security-endpoint/**',
      'x-pack/solutions/security/plugins/security_solution/**/*.{test,mock,test_helper}.{ts,tsx}',
      'x-pack/solutions/security/plugins/security_solution_ess/**/*.{test,mock,test_helper}.{ts,tsx}',
      'x-pack/solutions/security/plugins/security_solution_serverless/**/*.{test,mock,test_helper}.{ts,tsx}',
      'x-pack/solutions/security/plugins/timelines/**/*.{test,mock,test_helper}.{ts,tsx}',
      'x-pack/platform/plugins/shared/cases/**/*.{test,mock,test_helper}.{ts,tsx}',
      'src/platform/packages/shared/kbn-cell-actions/**/*.{test,mock,test_helper}.{ts,tsx}',
    ],
    rules: { '@typescript-eslint/no-non-null-assertion': 'error' },
  },
  {
    files: [
      'x-pack/solutions/security/plugins/ecs_data_quality_dashboard/**/*.{ts,tsx}',
      'x-pack/solutions/security/plugins/elastic_assistant/**/*.{ts,tsx}',
      'x-pack/platform/plugins/shared/automatic_import/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-elastic-assistant/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-elastic-assistant-common/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-langchain/**/*.{ts,tsx}',
      'x-pack/solutions/security/packages/**/*.{ts,tsx}',
      'x-pack/solutions/security/plugins/security_solution/**/*.{ts,tsx}',
      'x-pack/solutions/security/plugins/security_solution_ess/**/*.{ts,tsx}',
      'x-pack/solutions/security/plugins/security_solution_serverless/**/*.{ts,tsx}',
      'x-pack/solutions/security/plugins/timelines/**/*.{ts,tsx}',
      'x-pack/platform/plugins/shared/cases/**/*.{ts,tsx}',
      'src/platform/packages/shared/kbn-cell-actions/**/*.{ts,tsx}',
    ],
    excludeFiles: ['x-pack/solutions/security/packages/kbn-test-suites-xpack-security-endpoint/**'],
    rules: {
      '@typescript-eslint/no-this-alias': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      'no-useless-constructor': 'error',
    },
  },
  {
    files: [
      'x-pack/solutions/security/plugins/ecs_data_quality_dashboard/**/*.{js,mjs,ts,tsx}',
      'x-pack/solutions/security/plugins/elastic_assistant/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/plugins/shared/automatic_import/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/packages/shared/kbn-elastic-assistant/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/packages/shared/kbn-elastic-assistant-common/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/packages/shared/kbn-langchain/**/*.{js,mjs,ts,tsx}',
      'x-pack/solutions/security/packages/**/*.{js,mjs,ts,tsx}',
      'x-pack/solutions/security/plugins/security_solution/**/*.{js,mjs,ts,tsx}',
      'x-pack/solutions/security/plugins/security_solution_ess/**/*.{js,mjs,ts,tsx}',
      'x-pack/solutions/security/plugins/security_solution_serverless/**/*.{js,mjs,ts,tsx}',
      'x-pack/solutions/security/plugins/timelines/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/plugins/shared/cases/**/*.{js,mjs,ts,tsx}',
      'x-pack/solutions/security/packages/data-stream-adapter/**/*.{js,mjs,ts,tsx}',
      'src/platform/packages/shared/kbn-cell-actions/**/*.{js,mjs,ts,tsx}',
    ],
    excludeFiles: ['x-pack/solutions/security/packages/kbn-test-suites-xpack-security-endpoint/**'],
    rules: {
      complexity: 'warn',
      'no-undef': 'off',
      '@kbn/compat/eslint-require-atomic-updates': 'error',
      'accessor-pairs': 'error',
      'array-callback-return': 'error',
      'no-array-constructor': 'error',
      'no-bitwise': 'error',
      'no-continue': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-empty-character-class': 'error',
      'no-empty-pattern': 'error',
      'no-ex-assign': 'error',
      'no-extra-bind': 'error',
      'no-extra-boolean-cast': 'error',
      'no-extra-label': 'error',
      'no-func-assign': 'error',
      'no-implied-eval': 'error',
      'no-invalid-regexp': 'error',
      'no-inner-declarations': 'error',
      'no-lone-blocks': 'error',
      'no-multi-assign': 'error',
      'no-misleading-character-class': 'error',
      'no-new-native-nonconstructor': 'error',
      'no-obj-calls': 'error',
      'no-param-reassign': 'error',
      'unicorn/no-process-exit': 'error',
      'no-prototype-builtins': 'error',
      'no-self-compare': 'error',
      'no-shadow-restricted-names': 'error',
      'no-sparse-arrays': 'error',
      'no-this-before-super': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      'no-useless-call': 'error',
      'no-useless-catch': 'error',
      'no-useless-concat': 'error',
      'no-useless-computed-key': 'error',
      'no-useless-rename': 'error',
      'prefer-object-spread': 'error',
      'prefer-promise-reject-errors': 'error',
      'prefer-rest-params': 'error',
      'prefer-spread': 'error',
      'prefer-template': 'error',
      'symbol-description': 'error',
      'vars-on-top': 'error',
    },
  },
  {
    // Was an inline `/* eslint require-atomic-updates: ... */` comment, which oxlint doesn't support.
    files: [
      'x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/ml/ml.ts',
    ],
    rules: { '@kbn/compat/eslint-require-atomic-updates': ['error', { allowProperties: true }] },
  },
  // Scout tests
  {
    files: [
      '**/kbn-scout*/src/playwright/**/*.ts',
      'src/platform/plugins/**/test/scout_*/**/*.ts',
      'src/platform/plugins/**/test/scout/**/*.ts',
      'src/platform/packages/**/test/scout_*/**/*.ts',
      'src/platform/packages/**/test/scout/**/*.ts',
      'src/core/plugins/**/test/scout_*/**/*.ts',
      'src/core/plugins/**/test/scout/**/*.ts',
      'src/core/packages/**/test/scout_*/**/*.ts',
      'src/core/packages/**/test/scout/**/*.ts',
      'x-pack/**/plugins/**/test/scout_*/**/*.ts',
      'x-pack/**/plugins/**/test/scout/**/*.ts',
      'x-pack/**/packages/**/test/scout_*/**/*.ts',
      'x-pack/**/packages/**/test/scout/**/*.ts',
      'examples/**/test/scout_*/**/*.ts',
      'examples/**/test/scout/**/*.ts',
      'x-pack/examples/**/test/scout_*/**/*.ts',
      'x-pack/examples/**/test/scout/**/*.ts',
      'src/core/test/scout_*/**/*.ts',
      'src/core/test/scout/**/*.ts',
      'packages/**/test/scout{_*,}/**/*.ts',
    ],
    excludeFiles: ['src/platform/packages/shared/kbn-scout/src/playwright/**/*.test.ts'],
    rules: {
      'no-empty-pattern': 'off',
    },
  },
  /**
   * Lists overrides. These rules below are maintained and owned by
   * the people within the security-detection-engine team. Please see ping them
   * or check with them if you are encountering issues, have suggestions, or would
   * like to add, change, or remove any particular rule. Linters, Typescript, and rules
   * evolve and change over time just like coding styles, so please do not hesitate to
   * reach out.
   */
  {
    // ESLint matched `public/**/!(*.test).{js,mjs,ts,tsx}`; oxlint globs have no extglobs.
    files: ['x-pack/solutions/security/plugins/lists/public/**/*.{js,mjs,ts,tsx}'],
    excludeFiles: ['x-pack/solutions/security/plugins/lists/public/**/*.test.{js,mjs,ts,tsx}'],
    rules: {
      'react-perf/jsx-no-new-function-as-prop': 'error',
      'react-perf/jsx-no-new-object-as-prop': 'error',
      'react-perf/jsx-no-new-array-as-prop': 'error',
      '@kbn/compat/react-jsx-no-bind': 'error',
    },
  },
  {
    files: ['x-pack/solutions/security/plugins/lists/**/*.{js,mjs,ts,tsx}'],
    rules: {
      complexity: 'error',
      'no-undef': 'off',
      'sort-keys': 'error',
      '@kbn/compat/eslint-consistent-return': 'error',
      '@kbn/compat/import-order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', 'parent', 'sibling', 'index'],
          'newlines-between': 'always',
        },
      ],
      '@kbn/compat/eslint-require-atomic-updates': 'error',
      'accessor-pairs': 'error',
      'array-callback-return': 'error',
      'no-array-constructor': 'error',
      'func-style': ['error', 'expression'],
      'sort-imports': [
        'error',
        {
          ignoreDeclarationSort: true,
          ignoreCase: false,
          ignoreMemberSort: false,
          allowSeparatedGroups: false,
        },
      ],
      'no-bitwise': 'error',
      'no-continue': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-empty-character-class': 'error',
      'no-empty-pattern': 'error',
      'no-ex-assign': 'error',
      'no-extra-bind': 'error',
      'no-extra-boolean-cast': 'error',
      'no-extra-label': 'error',
      'no-func-assign': 'error',
      'no-implied-eval': 'error',
      'no-invalid-regexp': 'error',
      'no-inner-declarations': 'error',
      'no-lone-blocks': 'error',
      'no-multi-assign': 'error',
      'no-misleading-character-class': 'error',
      'no-new-native-nonconstructor': 'error',
      'no-obj-calls': 'error',
      'no-param-reassign': ['error', { props: true }],
      'unicorn/no-process-exit': 'error',
      'no-prototype-builtins': 'error',
      'no-self-compare': 'error',
      'no-shadow-restricted-names': 'error',
      'no-sparse-arrays': 'error',
      'no-this-before-super': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      'no-useless-call': 'error',
      'no-useless-catch': 'error',
      'no-useless-concat': 'error',
      'no-useless-computed-key': 'error',
      'no-useless-escape': 'error',
      'no-useless-rename': 'error',
      'no-void': 'error',
      'prefer-object-spread': 'error',
      'prefer-promise-reject-errors': 'error',
      'prefer-rest-params': 'error',
      'prefer-spread': 'error',
      'prefer-template': 'error',
      'symbol-description': 'error',
      'vars-on-top': 'error',
      '@typescript-eslint/no-this-alias': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      'no-useless-constructor': 'error',
      '@typescript-eslint/explicit-function-return-type': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      'no-template-curly-in-string': 'error',
      'prefer-destructuring': 'error',
    },
  },
  /**
   * Alerting Services overrides
   */
  {
    files: [
      'x-pack/platform/plugins/shared/actions/**/*.{ts,tsx}',
      'x-pack/platform/plugins/shared/alerting/**/*.{ts,tsx}',
      'x-pack/platform/plugins/shared/stack_alerts/**/*.{ts,tsx}',
      'x-pack/platform/plugins/shared/task_manager/**/*.{ts,tsx}',
      'x-pack/platform/plugins/shared/event_log/**/*.{ts,tsx}',
    ],
    rules: { '@typescript-eslint/no-explicit-any': 'error' },
  },
  {
    files: [
      'x-pack/platform/plugins/shared/stack_connectors/server/**/*.ts',
      'x-pack/platform/plugins/shared/triggers_actions_ui/server/**/*.ts',
    ],
    rules: { '@typescript-eslint/no-explicit-any': 'error' },
  },
  /**
   * Stack Connectors Specs package
   * This package contains common code for public and server side
   */
  {
    files: ['src/platform/packages/shared/kbn-connector-specs/**/*.{js,mjs,ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/no-this-alias': 'error',
    },
  },
  /**
   * Lens overrides
   */
  {
    files: ['x-pack/platform/plugins/shared/lens/**/*.{ts,tsx}'],
    rules: { '@typescript-eslint/no-explicit-any': 'error' },
  },
  /**
   * Onboarding team overrides
   */
  {
    files: [
      'x-pack/platform/plugins/shared/streams/**/*.{ts,tsx}',
      'x-pack/platform/plugins/shared/streams_app/**/*.{ts,tsx}',
      'x-pack/solutions/observability/plugins/observability_onboarding/**/*.{ts,tsx}',
      'x-pack/platform/plugins/shared/fields_metadata/**/*.{ts,tsx}',
      'x-pack/platform/plugins/shared/dataset_quality/**/*.{ts,tsx}',
      'x-pack/platform/plugins/shared/data_quality/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-streams-schema/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-streams-ai/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-streamlang/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-streamlang-yaml-editor/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-streamlang-tests/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-sample-parser/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-grok-heuristics/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-evals-suite-streams/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-dissect-heuristics/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/kbn-content-packs-schema/**/*.{ts,tsx}',
      'x-pack/platform/packages/private/kbn-data-quality/**/*.{ts,tsx}',
      'src/platform/packages/shared/kbn-xstate-utils/**/*.{ts,tsx}',
      'src/platform/packages/shared/kbn-use-tracked-promise/**/*.{ts,tsx}',
      'src/platform/packages/shared/kbn-timerange/**/*.{ts,tsx}',
      'src/platform/packages/shared/kbn-synthtrace/**/*.{ts,tsx}',
      'src/platform/packages/shared/kbn-synthtrace-client/**/*.{ts,tsx}',
      'src/platform/packages/shared/kbn-react-hooks/**/*.{ts,tsx}',
      'src/platform/packages/shared/kbn-otel-semantic-conventions/**/*.{ts,tsx}',
      'src/platform/packages/shared/kbn-otel-demo/**/*.{ts,tsx}',
      'src/platform/packages/shared/kbn-grok-ui/**/*.{ts,tsx}',
    ],
    rules: { '@typescript-eslint/no-explicit-any': 'error' },
  },
  /**
   * Custom Content overrides
   */
  {
    files: [
      'x-pack/platform/plugins/shared/custom_content/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/custom-content/**/*.{ts,tsx}',
    ],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    files: [
      'x-pack/platform/plugins/shared/custom_content/**/*.{ts,tsx}',
      'x-pack/platform/packages/shared/custom-content/**/*.{ts,tsx}',
    ],
    excludeFiles: ['**/*.test.{ts,tsx}'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'error' },
  },
  /**
   * Discover overrides
   */
  {
    files: [
      'src/platform/plugins/shared/discover/**/*.{js,mjs,ts,tsx}',
      'src/platform/plugins/shared/saved_search/**/*.{js,mjs,ts,tsx}',
    ],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': false }],
    },
  },
  /**
   * Enterprise Search overrides
   * NOTE: We also have a single rule at the bottom of the file that
   * overrides Prettier's default of not linting unnecessary backticks
   */
  {
    files: ['x-pack/solutions/search/plugins/enterprise_search/**/*.{ts,tsx}'],
    rules: {
      'react-hooks/exhaustive-deps': 'off',
      '@kbn/compat/typescript-member-ordering': ['warn', { default: { order: 'alphabetically' } }],
      '@kbn/compat/import-order': [
        'error',
        {
          groups: ['unknown', ['builtin', 'external'], 'internal', 'parent', 'sibling', 'index'],
          pathGroups: [
            {
              pattern:
                '{../../../../../../,../../../../../,../../../../,../../../,../../,../,./}{common/,*}__mocks__{*,/**}',
              group: 'unknown',
            },
            { pattern: '{**,.}/*.mock', group: 'unknown' },
            { pattern: 'react*', group: 'external', position: 'before' },
            { pattern: '{@elastic/**,@kbn/**,src/**}', group: 'internal' },
          ],
          pathGroupsExcludedImportTypes: [],
          alphabetize: { order: 'asc', caseInsensitive: true },
          'newlines-between': 'always-and-inside-groups',
        },
      ],
    },
  },
  {
    files: ['x-pack/solutions/search/plugins/enterprise_search/**/*.{ts,tsx}'],
    excludeFiles: [
      'x-pack/solutions/search/plugins/enterprise_search/**/*.{test,mock,test_helper}.{ts,tsx}',
    ],
    rules: { '@typescript-eslint/no-explicit-any': 'error' },
  },
  /**
   * Canvas overrides
   */
  {
    files: ['x-pack/platform/plugins/private/canvas/**/*.js'],
    rules: {
      radix: 'error',
      '@kbn/compat/import-order': [
        'error',
        { groups: ['builtin', 'external', 'internal', 'parent', 'sibling', 'index'] },
      ],
    },
  },
  {
    files: [
      'x-pack/platform/plugins/private/canvas/gulpfile.js',
      'x-pack/platform/plugins/private/canvas/scripts/*.js',
      'x-pack/platform/plugins/private/canvas/tasks/*.js',
      'x-pack/platform/plugins/private/canvas/tasks/**/*.js',
      'x-pack/platform/plugins/private/canvas/__tests__/**/*.js',
      'x-pack/platform/plugins/private/canvas/**/{__tests__,__test__,__jest__,__fixtures__,__mocks__}/**/*.js',
    ],
    rules: {
      '@kbn/compat/import-no-extraneous-dependencies': [
        'error',
        { devDependencies: true, peerDependencies: true, packageDir: REPO_ROOT },
      ],
    },
  },
  {
    files: ['x-pack/platform/plugins/private/canvas/canvas_plugin_src/**/*.js'],
    globals: { canvas: 'writable' },
  },
  {
    files: [
      'src/platform/packages/shared/kbn-flot-charts/**/*.{js,ts,tsx,d.ts}',
      'x-pack/platform/plugins/private/canvas/public/**/*.{js,ts,tsx}',
      'x-pack/platform/plugins/private/canvas/canvas_plugin_src/**/*.{js,ts,tsx}',
      'x-pack/platform/plugins/private/monitoring/public/components/chart/**/*.{js,ts,tsx}',
      'x-pack/platform/plugins/private/monitoring/public/components/sparkline/**/*.{js,ts,tsx}',
    ],
    rules: {
      'no-restricted-globals': [
        'error',
        ...RESTRICTED_GLOBALS,
        { name: '$', message: 'Import jQuery from @kbn/flot-charts instead of using the global.' },
        {
          name: 'jQuery',
          message: 'Import jQuery from @kbn/flot-charts instead of using the global.',
        },
      ],
    },
  },
  /**
   * Osquery overrides
   */
  {
    files: ['x-pack/platform/plugins/shared/osquery/**/*.{js,mjs,ts,tsx}'],
    rules: {
      '@kbn/compat/eslint-padding-line-between-statements': [
        'error',
        { blankLine: 'always', prev: ['block-like'], next: ['*'] },
        { blankLine: 'always', prev: ['*'], next: ['return'] },
      ],
      'for-direction': 'error',
      'getter-return': 'error',
      'no-async-promise-executor': 'error',
      'no-case-declarations': 'error',
      'no-class-assign': 'error',
      'no-compare-neg-zero': 'error',
      'no-constant-condition': 'error',
      'no-control-regex': 'error',
      'no-delete-var': 'error',
      'no-dupe-class-members': 'error',
      'no-dupe-else-if': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-empty-character-class': 'error',
      'no-empty-pattern': 'error',
      'no-ex-assign': 'error',
      'no-extra-boolean-cast': 'error',
      'no-fallthrough': 'error',
      'no-func-assign': 'error',
      'no-global-assign': 'error',
      'no-import-assign': 'error',
      'no-inner-declarations': 'error',
      'no-invalid-regexp': 'error',
      'no-irregular-whitespace': 'error',
      'no-loss-of-precision': 'error',
      'no-misleading-character-class': 'error',
      'no-nonoctal-decimal-escape': 'error',
      'no-obj-calls': 'error',
      'no-prototype-builtins': 'error',
      'no-redeclare': 'error',
      'no-regex-spaces': 'error',
      'no-self-assign': 'error',
      'no-setter-return': 'error',
      'no-shadow-restricted-names': 'error',
      'no-sparse-arrays': 'error',
      'no-this-before-super': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      'no-unsafe-negation': 'error',
      'no-useless-backreference': 'error',
      'no-useless-catch': 'error',
      'no-useless-escape': 'error',
      'require-yield': 'error',
      'valid-typeof': 'error',
    },
  },
  {
    files: ['x-pack/platform/plugins/shared/osquery/**/*.{ts,tsx,mts,cts}'],
    rules: {
      'getter-return': 'off',
      'no-class-assign': 'off',
      'no-dupe-class-members': 'off',
      'no-dupe-keys': 'off',
      'no-func-assign': 'off',
      'no-import-assign': 'off',
      'no-new-native-nonconstructor': 'off',
      'no-obj-calls': 'off',
      'no-redeclare': 'off',
      'no-setter-return': 'off',
      'no-this-before-super': 'off',
      'no-unreachable': 'off',
      'no-unsafe-negation': 'off',
      'no-var': 'error',
      'prefer-const': 'error',
      'prefer-rest-params': 'error',
      'prefer-spread': 'error',
    },
  },
  {
    files: ['x-pack/platform/plugins/shared/osquery/**/*.{js,mjs,ts,tsx}'],
    rules: {
      '@typescript-eslint/ban-ts-comment': 'error',
      'no-array-constructor': 'error',
      '@typescript-eslint/no-duplicate-enum-values': 'error',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-non-null-asserted-optional-chain': 'error',
      '@typescript-eslint/no-this-alias': 'error',
      '@typescript-eslint/no-unnecessary-type-constraint': 'error',
      '@typescript-eslint/no-unsafe-declaration-merging': 'error',
      '@typescript-eslint/no-wrapper-object-types': 'error',
      '@typescript-eslint/prefer-as-const': 'error',
      '@typescript-eslint/prefer-namespace-keyword': 'error',
      'arrow-body-style': ['error', 'as-needed'],
      'prefer-arrow-callback': 'error',
    },
  },
  {
    files: ['x-pack/platform/plugins/shared/osquery/**/*.{js,mjs}'],
    rules: {
      'no-unused-expressions': 'error',
      '@typescript-eslint/triple-slash-reference': 'error',
    },
  },
  {
    // ESLint matched `public/**/!(*.test).{js,mjs,ts,tsx}`; oxlint globs have no extglobs.
    files: ['x-pack/platform/plugins/shared/osquery/public/**/*.{js,mjs,ts,tsx}'],
    excludeFiles: ['x-pack/platform/plugins/shared/osquery/public/**/*.test.{js,mjs,ts,tsx}'],
    rules: {
      'react-perf/jsx-no-new-function-as-prop': 'error',
      'react-perf/jsx-no-new-object-as-prop': 'error',
      'react-perf/jsx-no-new-array-as-prop': 'error',
      '@kbn/compat/react-jsx-no-bind': 'error',
    },
  },
  /**
   * Defend Workflows overrides
   */
  {
    // Scout tests log in through named `browserAuth` helpers (`loginAsEndpointPolicyManager()`),
    // not `loginAsSecurityRole('<role>')`. This replaces the `**/*.{ts,tsx}` rule options from
    // typescript.mts, so its const enum selector is repeated here.
    files: [
      'x-pack/solutions/security/plugins/security_solution/test/scout/edr_*/**/*.ts',
      'x-pack/solutions/security/plugins/security_solution/test/scout_edr_real_fleet/**/*.ts',
    ],
    rules: {
      '@kbn/compat/eslint-no-restricted-syntax': [
        'error',
        {
          selector: 'TSEnumDeclaration[const=true]',
          message: 'Do not use `const` with enum declarations',
        },
        {
          selector: "CallExpression[callee.property.name='loginAsSecurityRole']",
          message:
            "Log in with a named browserAuth helper, e.g. `await browserAuth.loginAsEndpointPolicyManager()`, not `loginAsSecurityRole('<role>')`. If the role has no helper yet, add one to the browserAuth fixture in @kbn/scout-security.",
        },
      ],
    },
  },
  /**
   * Platform Security Team overrides
   */
  {
    files: [
      'src/platform/plugins/private/interactive_setup/**/*.{js,mjs,ts,tsx}',
      'packages/kbn-mock-idp-plugin/**/*.{js,mjs,ts,tsx}',
      'src/platform/packages/private/kbn-mock-idp-utils/**/*.{js,mjs,ts,tsx}',
      'src/platform/packages/shared/kbn-security-hardening/**/*.{js,mjs,ts,tsx}',
      'src/platform/packages/shared/kbn-user-profile-components/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/plugins/shared/encrypted_saved_objects/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/test/encrypted_saved_objects_api_integration/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/plugins/shared/security/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/packages/private/security/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/packages/shared/security/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/test/security_api_integration/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/test/security_functional/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/plugins/shared/spaces/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/test/spaces_api_integration/**/*.{js,mjs,ts,tsx}',
    ],
    rules: {
      '@kbn/compat/import-order': [
        // This rule sorts import declarations
        'error',
        {
          groups: ['unknown', ['builtin', 'external'], 'internal', ['parent', 'sibling', 'index']],
          pathGroups: [
            { pattern: '{**,.}/*.test.mocks', group: 'unknown' },
            { pattern: '{@kbn/**,src/**,kibana{,/**}}', group: 'internal' },
          ],
          pathGroupsExcludedImportTypes: [],
          alphabetize: { order: 'asc', caseInsensitive: true },
          'newlines-between': 'always',
        },
      ],
      'sort-imports': [
        'error',
        {
          ignoreCase: true,
          ignoreDeclarationSort: true,
          ignoreMemberSort: false,
          allowSeparatedGroups: false,
        },
      ],
    },
  },
  /**
   * Do not allow `any`
   */
  {
    files: [
      'src/platform/packages/shared/kbn-analytics/**',
      'src/platform/plugins/private/kibana_usage_collection/**',
      'src/platform/plugins/shared/usage_collection/**',
      'src/platform/plugins/shared/telemetry/**',
      'src/platform/plugins/shared/telemetry_collection_manager/**',
      'src/platform/plugins/shared/telemetry_management_section/**',
      'x-pack/platform/plugins/private/telemetry_collection_xpack/**',
    ],
    rules: { '@typescript-eslint/no-explicit-any': 'error' },
  },
  {
    files: [
      'src/core/**',
      'x-pack/platform/plugins/shared/features/**',
      'x-pack/platform/plugins/shared/licensing/**',
      'x-pack/platform/plugins/shared/global_search/**',
      'x-pack/platform/plugins/shared/cloud/**',
      'src/platform/packages/shared/kbn-config-schema',
      'src/platform/plugins/shared/saved_objects_management/**',
      'src/platform/packages/shared/kbn-analytics/**',
      'src/platform/packages/private/kbn-telemetry-tools/**',
      'src/platform/plugins/private/kibana_usage_collection/**',
      'src/platform/plugins/shared/usage_collection/**',
      'src/platform/plugins/shared/telemetry/**',
      'src/platform/plugins/shared/telemetry_collection_manager/**',
      'src/platform/plugins/shared/telemetry_management_section/**',
      'x-pack/platform/plugins/private/telemetry_collection_xpack/**',
    ],
    rules: {
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-check': false, 'ts-expect-error': false, 'ts-ignore': true, 'ts-nocheck': false },
      ],
    },
  },
  /**
   * Workflows Team: generic rules
   */
  {
    files: [
      'x-pack/platform/plugins/shared/workflows_management/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/plugins/shared/workflows_execution_engine/**/*.{js,mjs,ts,tsx}',
      'x-pack/platform/plugins/shared/workflows_extensions/**/*.{js,mjs,ts,tsx}',
      'src/platform/packages/shared/kbn-workflows/**/*.{js,mjs,ts,tsx}',
      'src/platform/packages/shared/kbn-workflows-ui/**/*.{js,mjs,ts,tsx}',
    ],
    rules: {
      complexity: 'warn',
      'no-undef': 'off',
      '@kbn/compat/eslint-require-atomic-updates': 'error',
      '@kbn/compat/import-order': [
        // This rule sorts import declarations
        'error',
        {
          groups: ['unknown', ['builtin', 'external'], 'internal', ['parent', 'sibling', 'index']],
          pathGroups: [
            { pattern: '{**,.}/*.test.mocks', group: 'unknown' },
            { pattern: '{@kbn/**,src/**,kibana{,/**}}', group: 'internal' },
          ],
          pathGroupsExcludedImportTypes: [],
          alphabetize: { order: 'asc', caseInsensitive: true },
        },
      ],
      'accessor-pairs': 'error',
      'array-callback-return': 'error',
      'no-array-constructor': 'error',
      'no-bitwise': 'error',
      'no-continue': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-empty-character-class': 'error',
      'no-empty-pattern': 'error',
      'no-ex-assign': 'error',
      'no-extra-bind': 'error',
      'no-extra-boolean-cast': 'error',
      'no-extra-label': 'error',
      'no-func-assign': 'error',
      'no-implied-eval': 'error',
      'no-invalid-regexp': 'error',
      'no-inner-declarations': 'error',
      'no-lone-blocks': 'error',
      'no-multi-assign': 'error',
      'no-misleading-character-class': 'error',
      'no-new-native-nonconstructor': 'error',
      'no-obj-calls': 'error',
      'no-param-reassign': 'error',
      'unicorn/no-process-exit': 'error',
      'no-prototype-builtins': 'error',
      'no-self-compare': 'error',
      'no-shadow-restricted-names': 'error',
      'no-sparse-arrays': 'error',
      'no-this-before-super': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      'no-useless-call': 'error',
      'no-useless-catch': 'error',
      'no-useless-concat': 'error',
      'no-useless-computed-key': 'error',
      'no-useless-rename': 'error',
      'prefer-object-spread': 'error',
      'prefer-promise-reject-errors': 'error',
      'prefer-rest-params': 'error',
      'prefer-spread': 'error',
      'prefer-template': 'error',
      'symbol-description': 'error',
      'vars-on-top': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/no-this-alias': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      'no-useless-constructor': 'error',
      'sort-imports': [
        'error',
        {
          ignoreCase: true,
          ignoreDeclarationSort: true,
          ignoreMemberSort: false,
          allowSeparatedGroups: false,
        },
      ],
    },
  },
  /**
   * Workflows Team: test files
   */
  {
    files: [
      'x-pack/platform/plugins/shared/workflows_management/**/*.{test,mock,test_helper}.{ts,tsx}',
      'x-pack/platform/plugins/shared/workflows_execution_engine/**/*.{test,mock,test_helper}.{ts,tsx}',
      'x-pack/platform/plugins/shared/workflows_extensions/**/*.{test,mock,test_helper}.{ts,tsx}',
      'src/platform/packages/shared/kbn-workflows/**/*.{test,mock,test_helper}.{ts,tsx}',
      'src/platform/packages/shared/kbn-workflows-ui/**/*.{test,mock,test_helper}.{ts,tsx}',
    ],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  /**
   * Workflows Team: scripts files
   */
  {
    files: ['src/platform/packages/shared/kbn-workflows/scripts/**/*.{js,ts}'],
    rules: {
      'no-console': 'off',
      'unicorn/no-process-exit': 'off',
    },
  },
  /**
   * Code inside .buildkite runs separately from everything else in CI, before bootstrap, with Node. It needs a few tweaks because of this.
   */
  { files: ['.buildkite/**/*.{cjs,js,mjs,ts}'], rules: { 'no-console': 'off' } },
  /**
   * Pipeline scripts print the generated pipeline to stdout, which is uploaded to Buildkite as yaml.
   */
  {
    files: [
      '.buildkite/scripts/pipelines/evals_pr/pipeline.ts',
      '.buildkite/scripts/pipelines/pull_request/pipeline.ts',
      '.buildkite/scripts/pipelines/static_checks/pipeline.ts',
    ],
    rules: {
      '@kbn/compat/eslint-no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.object.name='console'][callee.property.name!=/^(warn|error)$/]",
          message:
            'Debug logging to stdout in this file will attempt to upload the log message as yaml to buildkite, which might result in pipeline syntax error. Use emitPipeline() to upload steps, or log to stderr.',
        },
      ],
    },
  },
  /**
   * Repository tooling packages run outside the standard application bundles and need a few targeted lint overrides.
   */
  {
    files: [
      'src/platform/packages/*/kbn-repo-*/**/*',
      'packages/kbn-repo-*/**/*',
      'packages/kbn-validate-next-docs-cli/**/*',
      'packages/kbn-find-used-node-modules/**/*',
    ],
    rules: { 'max-classes-per-file': 'off' },
  },
  // These packages are CLI tools.
  { files: ['packages/kbn-dependency-usage/**/*.{ts,tsx}'], rules: { 'no-console': 'off' } },
  { files: ['packages/kbn-dependency-ownership/**/*.{ts,tsx}'], rules: { 'no-console': 'off' } },
  /**
   * Generated parser. Its `prefer-const` disable comments sit where ESLint reported, which is not where oxlint reports.
   */
  {
    files: [
      'x-pack/solutions/observability/plugins/synthetics/server/synthetics_service/formatters/variable_parser.js',
    ],
    rules: { 'prefer-const': 'off' },
  },
  /**
   * Moved from inline `eslint-env`, `global` and `eslint <rule>: [...]` comments, which oxlint
   * doesn't read.
   */
  {
    files: [
      'src/platform/packages/shared/kbn-jest/src/setup/after_env.integration.js',
      'src/platform/packages/shared/kbn-jest/src/setup/enzyme.js',
      'src/platform/packages/shared/kbn-jest/src/setup/mocks.eui.js',
      'src/platform/packages/shared/kbn-jest/src/setup/mocks.kbn_i18n_react.js',
      'src/platform/packages/shared/kbn-jest/src/setup/mocks.moment_timezone.js',
      'src/platform/packages/shared/kbn-jest/src/setup/mocks.pdfmake.js',
      'src/platform/packages/shared/kbn-jest/src/setup/mocks.vega.js',
      'src/platform/packages/shared/kbn-jest/src/setup/react_testing_library.js',
      'x-pack/platform/plugins/private/monitoring/public/components/sparkline/__mocks__/plugins/xpack_main/jquery_flot.js',
      'x-pack/platform/plugins/shared/agent_builder/jest.setup.js',
    ],
    env: { jest: true },
  },
  {
    files: ['packages/kbn-rspack-optimizer/src/hmr/hmr_client.js'],
    globals: { __KBN_HMR_PORT__: 'readonly', __webpack_hash__: 'readonly' },
  },
  {
    files: [
      'x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_creation_ui/components/description_step/index.tsx',
      'x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/components/add_exception_flyout/reducer.ts',
    ],
    rules: { complexity: ['error', 25] },
  },
  {
    files: [
      'x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/utils/helpers.tsx',
    ],
    // ESLint used 21. Oxlint also counts default parameters and each `?.`, which ESLint 8 doesn't,
    // and that puts `getPrepopulatedBehaviorException` at 41.
    rules: { complexity: ['error', 41] },
  },
  {
    // Oxlint's code path analysis throws on shorthand ambient modules (`declare module '*.css';`),
    // which fails every rule in the file. Declaration files have no code for these rules to check.
    files: ['**/*.d.ts'],
    rules: {
      '@kbn/compat/eslint-consistent-return': 'off',
      '@kbn/compat/eslint-require-atomic-updates': 'off',
    },
  },
];

/**
 * Overrides moved from nested `.eslintrc` files. ESLint applied those after the root config, so
 * they stay last.
 */
export const nestedConfigOverrides: OxlintOverride[] = [
  {
    files: [
      'src/platform/packages/shared/kbn-kibana-utils-browser/**/*',
      'src/platform/packages/shared/kbn-kibana-utils-common/**/*',
      'src/platform/packages/shared/kbn-kibana-utils-server/**/*',
      'src/platform/plugins/shared/embeddable/**/*',
      'src/platform/plugins/shared/expressions/**/*',
      'src/platform/plugins/shared/kibana_utils/**/*',
      'x-pack/examples/embedded_lens_example/**/*',
      'x-pack/examples/exploratory_view_example/**/*',
      'x-pack/examples/lens_config_builder_example/**/*',
      'x-pack/examples/lens_embeddable_inline_editing_example/**/*',
      'x-pack/examples/testing_embedded_lens/**/*',
      'x-pack/examples/third_party_lens_navigation_prompt/**/*',
      'x-pack/examples/third_party_vis_lens_example/**/*',
      'x-pack/solutions/security/plugins/kubernetes_security/**/*',
      'x-pack/solutions/security/plugins/session_view/**/*',
    ],
    rules: { '@typescript-eslint/consistent-type-definitions': 'off' },
  },
  {
    files: ['src/platform/plugins/shared/expressions/**/*'],
    rules: { '@typescript-eslint/no-explicit-any': ['error', { ignoreRestArgs: true }] },
  },
  {
    files: [
      'src/platform/packages/shared/kbn-ambient-ui-types/**/*.d.ts',
      'x-pack/platform/plugins/shared/inference/scripts/evaluation/**/*.spec.ts',
      'x-pack/solutions/observability/plugins/observability_ai_assistant_app/scripts/evaluation/**/*.spec.ts',
    ],
    rules: {
      '@typescript-eslint/triple-slash-reference': 'off',
      '@kbn/compat/eslint-spaced-comment': 'off',
    },
  },
  {
    // Generated by `kbn-workflows/scripts/generate_{es,kibana}_connectors`
    files: [
      'src/platform/packages/shared/kbn-workflows/spec/elasticsearch/generated/**/*',
      'src/platform/packages/shared/kbn-workflows/spec/kibana/generated/**/*',
    ],
    rules: { '@kbn/compat/typescript-naming-convention': 'off' },
  },
  {
    files: [
      'packages/kbn-plugin-check/**/*',
      'x-pack/solutions/security/plugins/security_solution/public/management/cypress/**/*',
      'x-pack/solutions/security/test/security_solution_cypress/cypress/**/*',
    ],
    rules: { '@kbn/compat/import-no-extraneous-dependencies': 'off' },
  },
  {
    // `env: { 'cypress/globals': true }` in the security Cypress folders
    files: [
      'x-pack/solutions/security/plugins/security_solution/public/management/cypress/**/*',
      'x-pack/solutions/security/test/security_solution_cypress/cypress/**/*',
    ],
    globals: {
      cy: 'readonly',
      Cypress: 'readonly',
      expect: 'readonly',
      assert: 'readonly',
      chai: 'readonly',
    },
  },
  {
    // Graph algorithms over typed arrays, ported from the PleXus co-processor: hashes and bit sets
    // are bitwise by nature, and each file keeps the classes of its source so the two stay comparable.
    files: ['x-pack/platform/packages/shared/kbn-graph-algorithms/src/whole_graph/**/*.ts'],
    rules: { 'no-bitwise': 'off', 'max-classes-per-file': 'off' },
  },
];

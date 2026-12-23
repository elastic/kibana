/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// For a detailed explanation regarding each configuration property, visit:
// https://jestjs.io/docs/en/configuration.html

const ciStatsJestReporter = [
  '<rootDir>/src/platform/packages/shared/kbn-jest/src/ci_stats_jest_reporter.ts',
  {
    testGroupType: process.env.TEST_GROUP_TYPE_UNIT,
  },
];

const scoutReporter = [
  '<rootDir>/src/platform/packages/private/kbn-scout-reporting/src/reporting/jest',
  { name: 'Jest tests (unit)', configCategory: 'unit-test' },
];

// What differs between browser (jsdom) and Node test files. Node test files get the Node-relevant
// setup files only, so they don't load jest-dom, React Testing Library and the web streams polyfill
// (Node's own web streams are used instead). They leave `testEnvironment` unset: setting it to
// 'node' has side effects (https://github.com/elastic/kibana/pull/138877#issuecomment-1222366247).
const ENVIRONMENTS = {
  jsdom: {
    testEnvironment: 'jest-environment-jsdom',
    setupFiles: [
      'core-js/stable',
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/polyfills.jsdom.js',
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/enzyme.js',
    ],
    setupFilesAfterEnv: [
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/disallow_code_generation.js',
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/stack_trace_limit.js',
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/setup_test.js',
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/mocks.moment_timezone.js',
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/mocks.eui.js',
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/react_testing_library.js',
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/mocks.kbn_i18n_react.js',
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/mocks.vega.js',
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/mocks.pdfmake.js',
    ],
    snapshotSerializers: [
      '<rootDir>/src/platform/packages/shared/react/kibana_mount/test_helpers/react_mount_serializer.ts',
      'enzyme-to-json/serializer',
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/enzyme_emotion_serializer.js',
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/emotion.js',
    ],
  },
  node: {
    setupFiles: [],
    setupFilesAfterEnv: [
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/disallow_code_generation.js',
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/stack_trace_limit.js',
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/mocks.moment_timezone.js',
    ],
    snapshotSerializers: [],
    haste: { throwOnModuleCollision: true },
  },
};

const getRuntime = (lazy) => {
  // `node scripts/jest_import_report` records the modules each test file loads, on top of the
  // runtime the lazy-require mode uses
  if (process.env.KBN_JEST_IMPORT_REPORT_DIR) {
    return lazy
      ? '<rootDir>/src/platform/packages/shared/kbn-jest/src/import_report/import_report_lazy_runtime.js'
      : '<rootDir>/src/platform/packages/shared/kbn-jest/src/import_report/import_report_runtime.js';
  }
  return lazy
    ? '<rootDir>/src/platform/packages/shared/kbn-jest/src/lazy_require_runtime.js'
    : undefined;
};

/**
 * Builds a `@kbn/jest` preset for a lazy-require mode (see `getLazyRequireMode()`) and a test
 * environment.
 *
 * @param {{ lazyRequire: 'off' | 'packages' | 'all', environment: 'jsdom' | 'node' }} options
 * @returns {import("@jest/types").Config.InitialOptions}
 */
const createJestPreset = ({ lazyRequire, environment }) => {
  const lazy = lazyRequire !== 'off';
  const runtime = getRuntime(lazy);
  const { setupFilesAfterEnv, ...environmentOptions } = ENVIRONMENTS[environment];

  return {
    retryTimes: process.env.CI ? 3 : 0,

    // The directory where Jest should output its coverage files
    coverageDirectory: '<rootDir>/target/kibana-coverage/jest',

    // An array of regexp pattern strings used to skip coverage collection
    coveragePathIgnorePatterns: ['/node_modules/', '.*\\.d\\.ts', 'jest\\.config\\.js'],

    // A list of reporter names that Jest uses when writing coverage reports
    coverageReporters: ['html', 'text'],

    // An array of file extensions your modules use
    moduleFileExtensions: ['ts', 'tsx', 'js', 'mjs', 'json', 'node'],

    moduleNameMapper: {
      // do not use these, they're so slow. We have a custom resolver that can handle resolving different types of requests.
    },

    // An array of regexp pattern strings, matched against all module paths before considered 'visible' to the module loader
    modulePathIgnorePatterns: ['__fixtures__/', 'target/'],

    // Use this configuration option to add custom reporters to Jest
    reporters: [
      'default',
      [
        '<rootDir>/src/platform/packages/shared/kbn-jest/src/slow_test_reporter.js',
        {
          warnOnSlowerThan: 300,
          color: true,
        },
      ],
      [
        '<rootDir>/src/platform/packages/shared/kbn-jest/src/junit_reporter',
        {
          rootDirectory: '.',
        },
      ],
      ...(process.env.TEST_GROUP_TYPE_UNIT ? [ciStatsJestReporter] : []),
      ...(['1', 'yes', 'true'].includes(process.env.SCOUT_REPORTER_ENABLED) ? [scoutReporter] : []),
    ],

    ...environmentOptions,

    // A list of paths to modules that run some code to configure or set up the testing framework before each test
    setupFilesAfterEnv: [
      ...setupFilesAfterEnv,
      ...(lazy
        ? ['<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/lazy_require.js']
        : []),
      ...(process.env.CI
        ? ['<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/disable_console_logs.js']
        : []),
    ],

    snapshotFormat: {
      escapeString: true,
      printBasicPrototype: true,
    },

    // Formats test files with oxfmt when inline snapshots are written
    prettierPath: '<rootDir>/src/platform/packages/shared/kbn-jest/src/oxfmt_prettier.js',

    // The glob patterns Jest uses to detect test files
    testMatch: ['**/*.test.{js,mjs,ts,tsx}'],

    // An array of regexp pattern strings that are matched against all test paths, matched tests are skipped
    testPathIgnorePatterns: [
      '<rootDir>/packages/kbn-ui-framework/dist/',
      '<rootDir>/packages/kbn-pm/dist/',
      `integration_tests/`,
    ],

    // A map from regular expressions to paths to transformers
    transform: {
      '^.+\\.(js|mjs|tsx?)$': [
        '<rootDir>/src/platform/packages/shared/kbn-jest/src/transforms/swc/index.js',
        { lazyRequire },
      ],
      // these CommonJS builds load dependencies with dynamic import(), which Jest can't run without --experimental-vm-modules
      '[/\\\\]node_modules[/\\\\]@opentelemetry[/\\\\]otlp-(grpc-)?exporter-base[/\\\\].+\\.cjs$': [
        '<rootDir>/src/platform/packages/shared/kbn-jest/src/transforms/swc/index.js',
        { lazyRequire },
      ],
      '^.+\\.(txt|html|yaml|yml)?$':
        '<rootDir>/src/platform/packages/shared/kbn-jest/src/transforms/raw.js',
      '^.+\\.peggy?$': '<rootDir>/src/platform/packages/shared/kbn-jest/src/transforms/peggy.js',
      '^.+\\.text?$': '<rootDir>/src/platform/packages/shared/kbn-jest/src/transforms/dot_text.js',
    },

    // An array of regexp pattern strings that are matched against all source file paths, matched files will skip transformation
    transformIgnorePatterns: [
      // ignore all node_modules except packages that require transforms for ESM syntax such as dynamic import()
      // since ESM modules are not natively supported in Jest yet (https://github.com/facebook/jest/issues/4842)
      '[/\\\\]node_modules(?![\\/\\\\](@apidevtools/json-schema-ref-parser|node-diff3|@elastic/eui/es|@xyflow|@rjsf|@x0k/json-schema-merge|byte-size|monaco-editor|monaco-yaml|monaco-promql|@marijn/find-cluster-break|monaco-languageserver-types|monaco-marker-data-provider|monaco-worker-manager|vscode-languageserver-types|yaml-language-server|d3-hierarchy|d3-interpolate|d3-color|d3-drag|d3-selection|d3-zoom|d3-dispatch|d3-transition|d3-timer|d3-ease|date-fns|react-day-picker|langchain|langsmith|@cfworker|gpt-tokenizer|flat|@langchain|eventsource-parser|exit-hook|fast-check|@fast-check/jest|@tanstack|quickselect|rbush|zod/v4|vega-interpreter|vega-util|vega-tooltip|@modelcontextprotocol|pkce-challenge|ansi-styles|just-bash|react-monaco-editor|msw|@msw|@mswjs|cookie|@bundled-es-modules|until-async|rettime|@open-draft|react-markdown|@ungap/structured-clone|bail|ccount|character-entities[^/\\\\]*|character-reference-invalid|comma-separated-tokens|decode-named-character-reference|devlop|escape-string-regexp|estree-util-[^/\\\\]*|hast-util-[^/\\\\]*|html-url-attributes|html-void-elements|hastscript|inversify|@inversifyjs|is-alphabetical|is-alphanumerical|is-decimal|is-hexadecimal|is-plain-obj|longest-streak|markdown-table|mdast-util-[^/\\\\]*|micromark[^/\\\\]*|parse-entities|parse5|property-information|rehype-raw|rehype-sanitize|remark-gfm|remark-parse|remark-rehype|space-separated-tokens|stringify-entities|trim-lines|trough|unified|unist-util-[^/\\\\]*|uuid|vfile[^/\\\\]*|web-namespaces|zwitch|copy-anything|is-what|@faker-js|globby|unicorn-magic|is-path-inside|slash|@sindresorhus/merge-streams|jsondiffpatch|query-string|decode-uri-component|split-on-first|filter-obj|cbor2|@cto.af/wtf8|get-port|http-proxy-agent|https-proxy-agent|proxy|agent-base|proxy-agent-negotiate|mocha/))[/\\\\].+\\.m?js$',
      'packages/kbn-pm/dist/index.js',
      '[/\\\\]node_modules(?![\\/\\\\](langchain|langsmith|@langchain|zod/v4|get-port|http-proxy-agent|https-proxy-agent|proxy|agent-base|proxy-agent-negotiate))/dist/[/\\\\].+\\.js$',
      '[/\\\\]node_modules(?![\\/\\\\](langchain|langsmith|@langchain|zod/v4|get-port|http-proxy-agent|https-proxy-agent|proxy|agent-base|proxy-agent-negotiate))/dist/util/[/\\\\].+\\.js$',
    ],

    // An array of regexp pattern strings that are matched against all source file paths, matched files to include/exclude for code coverage
    collectCoverageFrom: [
      '**/*.{js,mjs,jsx,ts,tsx}',
      '!**/{__test__,__snapshots__,__examples__,*mock*,tests,test_helpers,integration_tests,types}/**/*',
      '!**/*mock*.{ts,tsx}',
      '!**/*.test.{ts,tsx}',
      '!**/*.d.ts',
      '!**/index.{js,ts,tsx}',
    ],

    watchPathIgnorePatterns: ['.*/__tmp__/.*'],

    resolver: '<rootDir>/src/platform/packages/shared/kbn-jest/src/resolver.js',

    ...(runtime ? { runtime } : {}),

    // Without lazy requires, a test file's modules load before its tests start, untimed. With them,
    // the first test that uses a module pays for loading it and everything beneath it, which can take
    // seconds, so the default timeout allows for that. Configs that set their own testTimeout keep it.
    ...(lazy ? { testTimeout: 15_000 } : {}),

    testResultsProcessor:
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/result_processors/logging_result_processor.js',
  };
};

module.exports = { createJestPreset };

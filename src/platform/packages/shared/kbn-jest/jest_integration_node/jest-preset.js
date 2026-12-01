/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const preset = require('../jest-preset');

const presetClone = { ...preset };

delete presetClone.testEnvironment; // simply redefining as `testEnvironment: 'node'` has some weird side-effects (https://github.com/elastic/kibana/pull/138877)

/** @type {import("@jest/types").Config.InitialOptions} */
module.exports = {
  ...presetClone,
  testMatch: ['**/integration_tests**/*.test.{js,mjs,ts,tsx}'],
  testPathIgnorePatterns: preset.testPathIgnorePatterns.filter(
    (pattern) => !pattern.includes('integration_tests')
  ),
  // An array of regexp pattern strings that are matched against, matched files will skip transformation:
  transformIgnorePatterns: [
    // since ESM modules are not natively supported in Jest yet (https://github.com/facebook/jest/issues/4842)
    '[/\\\\]node_modules(?![\\/\\\\](@apidevtools/json-schema-ref-parser|langchain|langsmith|gpt-tokenizer|flat|@langchain|eventsource-parser|exit-hook|@tanstack|zod/v4|ansi-styles|inversify|@inversifyjs|uuid|globby|unicorn-magic|is-path-inside|slash|@sindresorhus/merge-streams|jsondiffpatch|query-string|decode-uri-component|split-on-first|filter-obj|ccount|character-entities[^/\\\\]*|decode-named-character-reference|devlop|escape-string-regexp|longest-streak|markdown-table|mdast-util-[^/\\\\]*|micromark[^/\\\\]*|unist-util-[^/\\\\]*|zwitch|cbor2|@cto.af/wtf8|get-port|http-proxy-agent|https-proxy-agent|proxy|agent-base|proxy-agent-negotiate))[/\\\\].+\\.js$',
    '[/\\\\]node_modules(?![\\/\\\\](langchain|langsmith|@langchain|zod/v4|get-port|http-proxy-agent|https-proxy-agent|proxy|agent-base|proxy-agent-negotiate))/dist/[/\\\\].+\\.js$',
    '[/\\\\]node_modules(?![\\/\\\\](langchain|langsmith|@langchain|zod/v4|get-port|http-proxy-agent|https-proxy-agent|proxy|agent-base|proxy-agent-negotiate))/dist/util/[/\\\\].+\\.js$',
  ],
  setupFilesAfterEnv: [
    '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/disallow_code_generation.js',
    '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/after_env.integration.js',
    '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/mocks.moment_timezone.js',
  ],
  // Integration suites can run async cleanup after Jest tears down the environment, where a
  // deferred require() fails with "import after teardown".
  transform: {
    ...preset.transform,
    '^.+\\.(js|mjs|tsx?)$': [
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/transforms/swc/index.js',
      { lazyBarrels: false },
    ],
  },
  reporters: [
    'default',
    [
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/junit_reporter',
      {
        rootDirectory: '.',
        reportName: 'Jest Integration Tests',
      },
    ],
    [
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/ci_stats_jest_reporter.ts',
      {
        testGroupType: 'Jest Integration Tests',
      },
    ],
    ...(['1', 'yes', 'true'].includes(process.env.SCOUT_REPORTER_ENABLED)
      ? [
          [
            '<rootDir>/src/platform/packages/private/kbn-scout-reporting/src/reporting/jest',
            { name: 'Jest tests (integration, node)', configCategory: 'unit-integration-test' },
          ],
        ]
      : []),
  ],
  coverageReporters: !!process.env.CI
    ? [['json', { file: 'jest-integration.json' }]]
    : ['html', 'text'],

  snapshotSerializers: [],
  setupFiles: [],
  haste: {
    ...preset.haste,
    throwOnModuleCollision: true,
  },
};

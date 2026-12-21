/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OxlintOverride } from 'oxlint';

export const chromeOverrides: OxlintOverride[] = [
  /**
   * App UI code inside #app-main-container should use EUI breakpoint mixins/hooks
   * (or intrinsic flex/grid layout) instead of raw width @media queries, window.innerWidth,
   * or width matchMedia() calls, which measure the browser window instead of the app area.
   * Chrome shell packages that legitimately depend on the window are excluded.
   */
  {
    files: [
      'src/**/*.{js,jsx,ts,tsx}',
      'x-pack/**/*.{js,jsx,ts,tsx}',
      'examples/**/public/**/*.{js,jsx,ts,tsx}',
    ],
    excludeFiles: [
      '**/server/**',
      '**/server-internal/**',
      'src/core/packages/chrome/**',
      'src/platform/kbn-ui/chrome-layout/**',
      'src/platform/kbn-ui/side-navigation/**',
      'src/platform/kbn-ui/app-header/**',
      'src/platform/kbn-ui/app-menu/**',
      'src/platform/packages/shared/kbn-ftr-*/**',
      'src/platform/packages/shared/kbn-jest/**',
      'src/platform/packages/shared/kbn-scout/**',
      'src/platform/packages/shared/kbn-synthtrace-client/**',
      'src/platform/packages/shared/kbn-test-*/**',
      '**/*.{test,spec,mock,mocks,stories}.{js,jsx,ts,tsx}',
      '**/*.test_helpers.{js,jsx,ts,tsx}',
      '**/__tests__/**',
      '**/__mocks__/**',
      '**/__fixtures__/**',
      '**/__snapshots__/**',
      '**/__stories__/**',
      '**/test/**',
      '**/tests/**',
      '**/test_utils/**',
      '**/*test_utils.{js,jsx,ts,tsx}',
      '**/integration_tests/**',
      '**/scripts/**',
      '**/cypress/**',
      '**/e2e/**',
      '**/ftr_e2e/**',
      '**/.storybook/**',
      '**/assets/**',
    ],
    rules: {
      '@kbn/chrome/no_viewport_width_breakpoints': 'warn',
    },
  },
];

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { eslintCompatPlugin } from '@oxlint/plugins';
import { NoViewportWidthBreakpoints } from './rules/no_viewport_width_breakpoints';

/**
 * Custom lint rules for Kibana Chrome and app-area layout conventions, run by Oxlint through
 * `oxlint_plugin.js`; `eslintCompatPlugin` keeps them loadable by ESLint as
 * `'@kbn/eslint-plugin-chrome'`.
 * @internal
 */
export const { meta, rules } = eslintCompatPlugin({
  meta: { name: '@kbn/chrome' },
  rules: {
    no_viewport_width_breakpoints: NoViewportWidthBreakpoints,
  },
});

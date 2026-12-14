/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SafeLiquidEngineOptions } from '@kbn/liquid-engine';

/**
 * The tags a template may use. Templates have no partials, so the file-loading tags (`include`,
 * `render`, `layout`, and `block`, which only works with `layout`) are not available, and neither
 * are `increment` and `decrement`, which no template needs. Any other tag is a parse error.
 */
export const CUSTOM_CONTENT_ALLOWED_TAGS: readonly string[] = [
  'assign',
  'capture',
  'case',
  'comment',
  'for',
  'if',
  'unless',
  'break',
  'continue',
  'tablerow',
  'raw',
  'echo',
  'cycle',
  'liquid',
  '#',
];

/**
 * The options of the Liquid engine that fills a custom content template, for
 * `createSafeLiquidEngine` of `@kbn/liquid-engine`. The renderer fills the template with them and
 * the server checks the syntax of a generated template with the same ones, so a template the server
 * accepts is one the renderer can parse. Only the type of `@kbn/liquid-engine` is imported here, so
 * this package adds no static import of liquidjs to the browser code that uses it.
 */
export const CUSTOM_CONTENT_LIQUID_OPTIONS: Readonly<SafeLiquidEngineOptions> = {
  allowedTags: CUSTOM_CONTENT_ALLOWED_TAGS,
  strictFilters: false,
  strictVariables: false,
  outputEscape: 'escape',
  renderLimit: 1_000,
  memoryLimit: 100_000_000,
  parseLimit: 1_000_000,
};

/**
 * Filters a template may not use: `raw` turns off the escaping of a value, so data could write
 * markup. The renderer makes each a no-op and the server rejects the template.
 */
export const CUSTOM_CONTENT_FORBIDDEN_FILTERS: readonly string[] = ['raw'];

/**
 * Tags that write a value without escaping it (only `{{ }}` applies `outputEscape`). The server
 * rejects them in a generated template, and the renderer makes them escape, so a saved panel that
 * uses one keeps rendering (markup it writes itself shows as text).
 */
export const CUSTOM_CONTENT_UNESCAPED_TAGS: readonly string[] = ['echo', 'cycle'];

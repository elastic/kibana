/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FS, LiquidOptions } from 'liquidjs';
import { Liquid } from 'liquidjs';

/**
 * Tags that load another template by path. Templates rendered by a safe engine have no partials,
 * so these tags are never available and cannot be put back through `allowedTags`.
 */
export const PARTIAL_TAGS: readonly string[] = ['include', 'render', 'layout'];

/**
 * Options of {@link createSafeLiquidEngine}. The options that control template loading are fixed
 * by the factory and cannot be passed.
 */
export interface SafeLiquidEngineOptions extends Omit<
  LiquidOptions,
  | 'fs'
  | 'templates'
  | 'root'
  | 'partials'
  | 'layouts'
  | 'relativeReference'
  | 'dynamicPartials'
  | 'ownPropertyOnly'
> {
  /** Tags the templates may use. Required: every consumer states its own allowlist. */
  allowedTags: ReadonlySet<string> | readonly string[];
}

/**
 * The engine that {@link createSafeLiquidEngine} returns. It has no `registerTag` or `plugin`, so a
 * caller cannot add back a tag that the allowlist removed.
 */
export type SafeLiquidEngine = Omit<Liquid, 'registerTag' | 'plugin'>;

const throwFileReadingNotSupported = (filepath: string): never => {
  throw new Error(`File reading is not supported in templates. Attempted to read: ${filepath}`);
};

/**
 * A filesystem that has no files. It replaces the default one of liquidjs, which reads from disk
 * on Node.js and, in its browser build, resolves file tags over the network.
 */
export const noopLiquidFs: FS = {
  exists: async () => false,
  existsSync: () => false,
  readFile: async (filepath: string) => throwFileReadingNotSupported(filepath),
  readFileSync: (filepath: string) => throwFileReadingNotSupported(filepath),
  resolve: (_dir: string, file: string, _ext: string) => file,
  contains: async () => false,
  containsSync: () => false,
  dirname: () => '',
  sep: '/',
};

/**
 * Creates a liquidjs engine that cannot load files: it uses {@link noopLiquidFs}, has no template
 * roots, and keeps only the tags in `allowedTags`, so any other tag is a parse error. No tag can be
 * added later, but a caller can still remove one. Variables resolve to own properties only.
 *
 * Throws when `allowedTags` names one of the {@link PARTIAL_TAGS}.
 */
export const createSafeLiquidEngine = (options: SafeLiquidEngineOptions): SafeLiquidEngine => {
  const { allowedTags, ...liquidOptions } = options;
  const allowed: ReadonlySet<string> = new Set(allowedTags);

  const partialTag = PARTIAL_TAGS.find((tag) => allowed.has(tag));
  if (partialTag) {
    throw new Error(`The "${partialTag}" tag loads files and cannot be allowed.`);
  }

  const engine = new Liquid({
    // Spread first so the values below always win, also for callers that bypass the types.
    ...liquidOptions,
    fs: noopLiquidFs,
    // liquidjs swaps `fs` for an in-memory one, and resets the roots and relative references,
    // whenever `templates` is set, so it must stay unset for the settings below to hold.
    templates: undefined,
    root: [],
    partials: [],
    layouts: [],
    relativeReference: false,
    dynamicPartials: false,
    ownPropertyOnly: true,
  });

  for (const tagName of Object.keys(engine.tags)) {
    if (!allowed.has(tagName)) {
      delete engine.tags[tagName];
    }
  }
  // Also blocks `registerTag` for callers that get around the type. Removing a tag still works, so
  // a caller can narrow the allowlist further.
  Object.preventExtensions(engine.tags);

  return engine;
};

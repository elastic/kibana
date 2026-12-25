/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { RE2JS } from 're2js';
import type { z } from 'zod/v4';

type CompiledRe2 = ReturnType<typeof RE2JS.compile>;

// RE2 never backtracks, so author-written patterns can't cause ReDoS. Zod's `.regex()`
// calls `test()` and `z.toJSONSchema()` reads `source`, so error messages and JSON
// Schema output stay the same as with a plain RegExp.
class Re2RegExp extends RegExp {
  constructor(
    pattern: string,
    private readonly re2: CompiledRe2
  ) {
    super(pattern);
  }

  override test(value: string): boolean {
    return this.re2.matcher(value).find();
  }
}

/**
 * RE2 matching time grows with the compiled program size times the value length, so a large
 * program blocks the event loop even in linear time. The limit is the one of the Cases observable
 * value patterns (`MAX_VALUE_PATTERN_PROGRAM_SIZE`).
 */
export const MAX_PATTERN_PROGRAM_SIZE = 2500;

// `programSize` is set only for a pattern that RE2 compiles to a program over the limit.
type Re2Compilation = { re2: CompiledRe2 } | { error: string; programSize?: number };

const compileRe2 = (pattern: string): Re2Compilation => {
  let re2: CompiledRe2;
  try {
    re2 = RE2JS.compile(pattern);
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  const programSize = re2.programSize();
  if (programSize > MAX_PATTERN_PROGRAM_SIZE) {
    return {
      error: `the compiled program size ${programSize} is over the limit of ${MAX_PATTERN_PROGRAM_SIZE}`,
      programSize,
    };
  }
  return { re2 };
};

const isValidJsRegExp = (pattern: string): boolean => {
  try {
    return new RegExp(pattern) instanceof RegExp;
  } catch {
    return false;
  }
};

const unsupportedPatternMessage = (pattern: string) =>
  `Pattern "${pattern}" is not supported by the RE2 regex engine (for example lookarounds, backreferences, or repeat counts over 1000)`;

const tooLargePatternMessage = (pattern: string, programSize: number) =>
  `Pattern "${pattern}" is too large for the RE2 regex engine: the compiled program size ${programSize} is over the limit of ${MAX_PATTERN_PROGRAM_SIZE}. Shorten the pattern or use smaller repeat counts`;

/**
 * What to do with a `pattern` that is valid JavaScript but that RE2 can't run: RE2 can't compile
 * it, or it compiles to a program over `MAX_PATTERN_PROGRAM_SIZE`.
 *
 * - `reject`: the field fails every value. Use it where the value comes from an untrusted caller.
 * - `native`: the pattern matches with JavaScript `RegExp`, which can backtrack. Use it only where
 *   the caller is authenticated.
 */
export type UnsupportedPatternMode = 'reject' | 'native';

/**
 * Adds a JSON Schema `pattern` check to a string schema. A pattern that RE2 can compile to a
 * program within `MAX_PATTERN_PROGRAM_SIZE` always matches with RE2. `unsupportedPattern` selects
 * what happens to the rest. An RE2 program over the limit never runs.
 */
export const applyPattern = <T extends z._ZodString>(
  schema: T,
  pattern: string,
  unsupportedPattern: UnsupportedPatternMode = 'reject'
): T => {
  const compiled = compileRe2(pattern);
  if ('error' in compiled) {
    const { programSize } = compiled;
    const isTooLarge = programSize !== undefined;
    // A pattern that is invalid in JavaScript too throws, as before. A pattern with RE2-only
    // syntax and a program over the limit has no engine to run on in `native` mode, so it throws
    // too: `RegExp` did not compile it before either.
    if (!isValidJsRegExp(pattern) && (!isTooLarge || unsupportedPattern === 'native')) {
      throw new Error(`Invalid pattern "${pattern}": ${compiled.error}`);
    }
    if (unsupportedPattern === 'native') {
      return schema.regex(new RegExp(pattern)) as T;
    }
    // A pattern that RE2 can't run fails closed. Throwing would make `fromJSONSchema` return
    // `undefined`, and most consumers then skip validation entirely.
    return schema.refine(() => false, {
      message: isTooLarge
        ? tooLargePatternMessage(pattern, programSize)
        : unsupportedPatternMessage(pattern),
    }) as T;
  }

  let regExp: RegExp;
  try {
    regExp = new Re2RegExp(pattern, compiled.re2);
  } catch {
    // RE2-only syntax, for example `(?P<name>...)`. Match without the RegExp wrapper.
    return schema.refine((value) => compiled.re2.matcher(value).find(), {
      message: `Invalid string: must match pattern ${pattern}`,
    }) as T;
  }
  return schema.regex(regExp) as T;
};

export interface UnsupportedJsonSchemaPattern {
  /** Path to the schema that holds the `pattern`, for example `['properties', 'email']`. */
  path: string[];
  pattern: string;
  error: string;
  /** Set when RE2 compiles the pattern to a program over `MAX_PATTERN_PROGRAM_SIZE`. */
  programSize?: number;
}

/** Keywords that hold values, not schemas. A `pattern` key inside them is data. */
const DATA_KEYWORDS = new Set(['default', 'examples', 'enum', 'const']);
/** Keywords that hold a map from a name to a schema. */
const SCHEMA_MAP_KEYWORDS = new Set(['properties', 'patternProperties', 'definitions', '$defs']);

/**
 * Lists `pattern` values that RE2 can't compile, or compiles to a program over
 * `MAX_PATTERN_PROGRAM_SIZE`; call it when the author saves a schema.
 */
export const getUnsupportedJsonSchemaPatterns = (
  jsonSchema: unknown
): UnsupportedJsonSchemaPattern[] => {
  const result: UnsupportedJsonSchemaPattern[] = [];

  // `keysAreNames` is true inside a keyword such as `properties`, whose keys name schemas.
  const visit = (node: unknown, path: string[], keysAreNames: boolean) => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, [...path, String(index)], false));
      return;
    }
    if (node === null || typeof node !== 'object') {
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (keysAreNames) {
        visit(value, [...path, key], false);
      } else if (key === 'pattern' && typeof value === 'string') {
        const compiled = compileRe2(value);
        if ('error' in compiled) {
          result.push({ path, pattern: value, ...compiled });
        }
      } else if (!DATA_KEYWORDS.has(key)) {
        visit(value, [...path, key], SCHEMA_MAP_KEYWORDS.has(key));
      }
    }
  };

  visit(jsonSchema, [], false);
  return result;
};

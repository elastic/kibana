/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RE2JS } from 're2js';

export const MAX_VALUE_PATTERN_PROGRAM_SIZE = 2500;

/**
 * Compiles a value pattern with RE2, which matches in linear time, so a pattern of a user cannot
 * stall the server. A pattern that RE2 does not support, such as one with a lookahead, a lookbehind
 * or a backreference, does not compile. The function returns `null` for it. It also returns `null`
 * for a pattern that compiles to a program larger than `MAX_VALUE_PATTERN_PROGRAM_SIZE`, because
 * a large program is slow to match and blocks the event loop even in linear time.
 */
export const compileValuePattern = (valuePattern: string): RE2JS | null => {
  try {
    const compiled = RE2JS.compile(valuePattern);
    return compiled.programSize() > MAX_VALUE_PATTERN_PROGRAM_SIZE ? null : compiled;
  } catch {
    return null;
  }
};

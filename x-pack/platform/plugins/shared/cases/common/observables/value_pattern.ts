/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RE2JS } from 're2js';

/**
 * Compiles a value pattern with RE2, which matches in linear time, so a pattern of a user cannot
 * stall the server. A pattern that RE2 does not support, such as one with a lookahead, a lookbehind
 * or a backreference, does not compile. The function returns `null` for it.
 */
export const compileValuePattern = (valuePattern: string): RE2JS | null => {
  try {
    return RE2JS.compile(valuePattern);
  } catch {
    return null;
  }
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RE2JS } from 're2js';

/** Matching time grows with compiled program size times message length. */
export const MAX_MESSAGE_FILTER_REGEX_PROGRAM_SIZE = 1000;

/**
 * Why a regex message filter cannot be saved: `invalid` when RE2 cannot compile it (no lookarounds
 * or backreferences), `too_large` when it compiles too large to match synchronously. Shared by the
 * API and the automation form, so both apply the same rules. Not exported from the `common` index,
 * to keep RE2 out of bundles that do not check patterns.
 */
export const getMessageFilterPatternIssue = (
  pattern: string
): 'invalid' | 'too_large' | undefined => {
  let programSize: number;
  try {
    programSize = RE2JS.compile(pattern).programSize();
  } catch {
    return 'invalid';
  }
  return programSize <= MAX_MESSAGE_FILTER_REGEX_PROGRAM_SIZE ? undefined : 'too_large';
};

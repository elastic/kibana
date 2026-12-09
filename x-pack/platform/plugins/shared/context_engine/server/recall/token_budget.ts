/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RecallResult } from '@kbn/context-engine-common';
import { estimateTextTokens } from '../utils/estimate_tokens';

export const packResultsToTokenBudget = (
  results: readonly RecallResult[],
  tokenBudget: number
): RecallResult[] => {
  const packed: RecallResult[] = [];
  let tokens = 0;

  for (const result of results) {
    const resultTokens = estimateTextTokens(JSON.stringify(result));
    if (packed.length > 0 && tokens + resultTokens > tokenBudget) {
      break;
    }
    packed.push(result);
    tokens += resultTokens;
  }

  return packed;
};

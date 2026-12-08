/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RecallFormat, RecallResult } from '@kbn/context-engine-common';
import { estimateTextTokens } from '../utils/estimate_tokens';
import { formatRecallResultAsYaml } from './format';

const serializeResultForTokenBudget = (result: RecallResult, format: RecallFormat): string => {
  switch (format) {
    case 'json':
      return JSON.stringify(result);
    case 'yaml':
      return formatRecallResultAsYaml(result);
    default: {
      const exhaustive: never = format;
      throw new Error(`Unknown recall format: ${String(exhaustive)}`);
    }
  }
};

export const packResultsToTokenBudget = (
  results: readonly RecallResult[],
  tokenBudget: number,
  format: RecallFormat = 'json'
): RecallResult[] => {
  const packed: RecallResult[] = [];
  let tokens = 0;

  for (const result of results) {
    const resultTokens = estimateTextTokens(serializeResultForTokenBudget(result, format));
    if (packed.length > 0 && tokens + resultTokens > tokenBudget) {
      break;
    }
    packed.push(result);
    tokens += resultTokens;
  }

  return packed;
};

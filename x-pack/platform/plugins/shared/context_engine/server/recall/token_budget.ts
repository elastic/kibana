/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RecallFormat, RecallResult } from '@kbn/context-engine-common';
import { estimateTextTokens, estimateUnroundedTextTokens } from '../utils/estimate_tokens';
import { formatRecallResultsAsYaml, YAML_RESULTS_HEADER } from './format';

export interface PackedRecallResults {
  readonly results: RecallResult[];
  readonly estimatedTokens: number;
}

export const packResultsToTokenBudget = (
  results: readonly RecallResult[],
  tokenBudget: number,
  format: RecallFormat = 'json'
): PackedRecallResults => {
  const packed: RecallResult[] = [];

  switch (format) {
    case 'json': {
      let tokens = 0;
      for (const result of results) {
        const resultTokens = estimateTextTokens(JSON.stringify(result));
        if (packed.length > 0 && tokens + resultTokens > tokenBudget) {
          break;
        }
        packed.push(result);
        tokens += resultTokens;
      }
      return { results: packed, estimatedTokens: tokens };
    }
    case 'yaml': {
      let tokens = estimateUnroundedTextTokens(YAML_RESULTS_HEADER);
      for (const result of results) {
        const itemYaml = formatRecallResultsAsYaml([result]).slice(YAML_RESULTS_HEADER.length);
        const resultTokens = estimateUnroundedTextTokens(itemYaml);
        if (packed.length > 0 && Math.ceil(tokens + resultTokens) > tokenBudget) {
          break;
        }
        packed.push(result);
        tokens += resultTokens;
      }
      return { results: packed, estimatedTokens: packed.length === 0 ? 0 : Math.ceil(tokens) };
    }
    default: {
      const exhaustive: never = format;
      throw new Error(`Unknown recall format: ${String(exhaustive)}`);
    }
  }
};

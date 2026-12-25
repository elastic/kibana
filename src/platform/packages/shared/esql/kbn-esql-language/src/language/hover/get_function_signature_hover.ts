/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { type ESQLFunction } from '@elastic/esql/types';
import { getFunctionDefinition } from '../../commands/definitions/utils/functions';
import {
  getFormattedFunctionSignature,
  getFormattedPromqlFunctionSignature,
} from '../../commands/definitions/utils/hover/functions';
import { fromCache, setToCache } from './hover_cache';
import { getPromqlFunctionDefinition } from '../../commands/definitions/utils/promql';

export async function getFunctionSignatureHover(
  fnNode: ESQLFunction
): Promise<Array<{ value: string }>> {
  const cacheKey = `fn:${fnNode.name}`;
  const cached = fromCache(cacheKey);
  if (cached) {
    return cached;
  }

  const fnDefinition = getFunctionDefinition(fnNode.name);
  if (fnDefinition) {
    const formattedSignature = getFormattedFunctionSignature(fnDefinition, fnNode);

    const result = [
      {
        value: `\`\`\`none
${formattedSignature}
\`\`\``,
      },
      { value: fnDefinition.description },
    ];

    setToCache(cacheKey, result);
    return result;
  } else {
    setToCache(cacheKey, []);
    return [];
  }
}

export function getPromqlFunctionSignatureHover(fnName: string): Array<{ value: string }> {
  const cacheKey = `promql:${fnName}`;
  const cached = fromCache(cacheKey);
  if (cached) return cached;

  const fnDefinition = getPromqlFunctionDefinition(fnName);
  if (!fnDefinition) {
    setToCache(cacheKey, []);
    return [];
  }

  const formattedSignature = getFormattedPromqlFunctionSignature(fnDefinition);
  const result = [
    {
      value: `\`\`\`none
${formattedSignature}
\`\`\``,
    },
    { value: fnDefinition.description },
  ];

  setToCache(cacheKey, result);
  return result;
}

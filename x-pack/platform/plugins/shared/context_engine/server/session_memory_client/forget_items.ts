/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { uniqBy } from 'lodash';
import pLimit from 'p-limit';
import {
  MAX_SESSION_MEMORY_FORGET_IDS,
  RECALL_AI_INDEX_PREFIX,
  type ForgetItem,
  type ForgetResult,
  type ForgetSessionMemoryResult,
} from '@kbn/context-engine-common';
import { MAX_RECALL_INCLUDE_ENTRY_LENGTH } from '../../common/constants';
import { validateAiIndexId } from '../../common/validation';

const MAX_CONCURRENT_AI_INDICES = 5;

export const validateForgetAiIndexSource = (source: string): string | undefined => {
  if (!source.startsWith(RECALL_AI_INDEX_PREFIX)) {
    return 'must start with ai_index:';
  }
  if (source.length > MAX_RECALL_INCLUDE_ENTRY_LENGTH) {
    return 'AI index id is too long';
  }
  return validateAiIndexId(source.slice(RECALL_AI_INDEX_PREFIX.length));
};

type PositionedItem = [position: number, item: ForgetItem];

interface ForgetBatch {
  size: number;
  memories: PositionedItem[];
  indices: PositionedItem[][];
}

export const groupForgetItems = (items: readonly ForgetItem[]): ForgetBatch => {
  if (items.length === 0 || items.length > MAX_SESSION_MEMORY_FORGET_IDS) {
    throw new Error(`Expected between 1 and ${MAX_SESSION_MEMORY_FORGET_IDS} items to forget`);
  }
  const unique = uniqBy(items, ({ source, id }) => JSON.stringify([source, id]));
  const groups = Map.groupBy(unique.entries(), ([, item]) => item.source);
  const memories = groups.get('session_memory') ?? [];
  groups.delete('session_memory');
  for (const source of groups.keys()) {
    const error = validateForgetAiIndexSource(source);
    if (error) {
      throw new Error(error);
    }
  }
  return { size: unique.length, memories, indices: [...groups.values()] };
};

export const forgetItems = async (
  { size, memories, indices }: ForgetBatch,
  memoryResults: readonly ForgetSessionMemoryResult[],
  forgetKi: (item: ForgetItem) => Promise<ForgetSessionMemoryResult>
): Promise<ForgetResult[]> => {
  const results = new Array<ForgetResult>(size);
  memories.forEach(([position], i) => {
    results[position] = { ...memoryResults[i], source: 'session_memory' };
  });
  // KIs in one index can share relationships. Let each cascade finish before the next delete.
  const limit = pLimit(MAX_CONCURRENT_AI_INDICES);
  await Promise.all(
    indices.map((group) =>
      limit(async () => {
        for (const [position, item] of group) {
          results[position] = { ...(await forgetKi(item)), source: item.source };
        }
      })
    )
  );
  return results;
};

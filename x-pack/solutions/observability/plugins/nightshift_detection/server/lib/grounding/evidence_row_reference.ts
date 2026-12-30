/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import {
  LOGS_REF_HASH_LENGTH,
  LOGS_REF_SET_PREFIX,
} from '../../../common/detection_triager_answer';
import type { EvidenceRefKind } from '../../../common/detection_triager_answer';

/**
 * The ref of the `index`th thing (1-based) a read returned. An evidence item's summary with no
 * `field` argument numbers within the item and says what it numbers (`E1-pattern#2`), so a pattern
 * and an example never share a ref. Every other read numbers within a set derived from
 * the query text that ran (`logs-1a2b3c#2`), so the same read always gives the same refs and no
 * counter is kept.
 */
export const createEvidenceRowReference = ({
  evidence,
  query,
  index,
}: {
  evidence?: { id: string; kind: EvidenceRefKind };
  query: string;
  index: number;
}): string => {
  if (evidence !== undefined) return `${evidence.id}-${evidence.kind}#${index}`;
  const hash = createHash('sha256').update(query).digest('hex').slice(0, LOGS_REF_HASH_LENGTH);
  return `${LOGS_REF_SET_PREFIX}${hash}#${index}`;
};

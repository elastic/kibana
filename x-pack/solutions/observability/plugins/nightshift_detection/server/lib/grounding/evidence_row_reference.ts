/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { LOGS_REF_SET_PREFIX } from '../../../common/detection_triager_answer';

const REF_HASH_LENGTH = 6;

/**
 * The ref of the `index`th thing (1-based) a read returned. An evidence item's summary with no
 * `field` argument numbers within the item (`E1#2`, given `evidenceId`); every other read numbers within a set derived from
 * the query text that ran (`logs-1a2b3c#2`), so the same read always gives the same refs and no
 * counter is kept.
 */
export const createEvidenceRowReference = ({
  evidenceId,
  query,
  index,
}: {
  evidenceId?: string;
  query: string;
  index: number;
}): string => {
  if (evidenceId !== undefined) return `${evidenceId}#${index}`;
  const hash = createHash('sha256').update(query).digest('hex').slice(0, REF_HASH_LENGTH);
  return `${LOGS_REF_SET_PREFIX}${hash}#${index}`;
};

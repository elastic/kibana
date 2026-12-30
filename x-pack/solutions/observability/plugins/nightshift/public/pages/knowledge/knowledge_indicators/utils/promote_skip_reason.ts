/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PromoteResult } from '../../../../data/rules/use_queries_api';
import type { QueryLinkCopy } from '../query_link_copy';

/** Why a promotion left queries behind, or `undefined` when it left none. */
export function getPromoteSkipReason(
  { skipped_ineligible: skippedIneligible }: PromoteResult,
  { ineligible }: Pick<QueryLinkCopy, 'ineligible'>
): string | undefined {
  return skippedIneligible > 0 ? ineligible : undefined;
}

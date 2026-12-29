/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { timeValueToMs } from '../../common/time_value';
import type { BoostRuleMatch, DataRetention } from '../../common/types';

export type TargetDetails = Pick<BoostRuleMatch, 'retention'>;

export const toRetention = (
  lifecycle: estypes.IndicesDataStream['lifecycle']
): DataRetention | undefined => {
  if (!lifecycle || lifecycle.enabled === false) {
    return { type: 'disabled' };
  }
  const value = lifecycle.effective_retention?.toString();
  if (value === undefined) {
    return { type: 'infinite' };
  }
  const inMilliseconds = timeValueToMs(value);
  return Number.isNaN(inMilliseconds) ? undefined : { type: 'value', value, inMilliseconds };
};

/** The retention of each data stream, by name. */
export const getTargetDetails = (
  dataStreams: estypes.IndicesDataStream[]
): Map<string, TargetDetails> =>
  new Map(dataStreams.map(({ name, lifecycle }) => [name, { retention: toRetention(lifecycle) }]));

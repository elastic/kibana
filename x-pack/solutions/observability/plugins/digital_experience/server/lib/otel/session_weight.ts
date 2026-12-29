/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import {
  SESSION_SAMPLING_RATE,
  SOURCE_SESSION_SAMPLING_RATE_FIELD,
} from '../../../common/session_sampling';

/** The runtime field with how many documents each one stands for. */
export const SESSION_WEIGHT_FIELD = 'digital_experience_session_weight';

/**
 * `1 / rate` for a document of a session recorded at `rate`, and 1 for one without a rate (an SDK
 * that doesn't report it records every session) or with one outside of (0, 1]: the same rule as
 * the ES|QL queries' (`sessionRateEval`). The field is skipped where no index maps it, and a rate
 * an index maps as text ("0.25") is parsed, as `TO_DOUBLE` does, instead of failing the search.
 */
const WEIGHT_SCRIPT = `
  double weight = 1;
  if (doc.containsKey(params.field) && doc[params.field].size() > 0) {
    def value = doc[params.field].value;
    double rate = 0;
    if (value instanceof Number) {
      rate = ((Number) value).doubleValue();
    } else {
      try {
        rate = Double.parseDouble(value.toString().trim());
      } catch (NumberFormatException e) {
        rate = 0;
      }
    }
    if (rate > 0 && rate <= 1) {
      weight = 1 / rate;
    }
  }
  emit(weight);
`;

/** The runtime field of the weights; add it to a search that sums them (`sessionWeightSum`). */
export const sessionWeightRuntimeMappings = (): estypes.MappingRuntimeFields => ({
  [SESSION_WEIGHT_FIELD]: {
    type: 'double',
    script: { source: WEIGHT_SCRIPT, params: { field: SOURCE_SESSION_SAMPLING_RATE_FIELD } },
  },
});

/**
 * The documents of a bucket counted as the sessions they come from stand for: each sampled
 * session is `1 / rate` times as many. Percentiles and ratios of the recorded sessions are left
 * as they are (see `extrapolatedCount`), only counts are scaled.
 */
export const sessionWeightSum = () =>
  ({
    sum: { field: SESSION_WEIGHT_FIELD },
  }) satisfies estypes.AggregationsAggregationContainer;

/**
 * The rule of a session summary's weight: `1 / rate` for a rate in (0, 1], else 1. An index that
 * doesn't map the rate field reads as no rate, instead of failing the search.
 */
const SUMMARY_WEIGHT_RATE = `
  double rate = doc.containsKey(params.rate) && doc[params.rate].size() > 0
    ? doc[params.rate].value
    : 1.0;
  boolean valid = rate > 0 && rate <= 1;
`;

const SUMMARY_SESSIONS_SCRIPT = `${SUMMARY_WEIGHT_RATE}
  return valid ? 1 / rate : 1.0;
`;

const SUMMARY_FIELD_SCRIPT = `${SUMMARY_WEIGHT_RATE}
  return valid ? _value / rate : _value;
`;

/**
 * A `sum` over session summaries, each weighted by `1 / session.sampling_rate` (1 without a rate
 * or with one outside of (0, 1]). Without `field` it counts the sessions the summaries stand for;
 * with one it scales that field's value (e.g. `page_load_count`).
 */
export const summaryWeightSum = (field?: string): estypes.AggregationsAggregationContainer => ({
  sum: {
    ...(field && { field }),
    script: {
      source: field ? SUMMARY_FIELD_SCRIPT : SUMMARY_SESSIONS_SCRIPT,
      params: { rate: SESSION_SAMPLING_RATE },
    },
  },
});

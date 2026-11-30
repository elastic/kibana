/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IndexPattern } from '@kbn/lens-common';

/**
 * Time zone a `date_histogram` on `sourceField` is aligned in, resolved like the aggregation does:
 * a field that forces UTC, then a rollup `time_zone`, then the `dateFormat:tz` setting.
 */
export const getDateHistogramTimeZone = (
  indexPattern: IndexPattern,
  sourceField: string | undefined,
  configuredTimeZone: string | undefined
): string | undefined => {
  if (!sourceField) {
    return configuredTimeZone;
  }
  const { fields, typeMeta } = indexPattern.spec;
  if (fields?.[sourceField]?.timeZone?.includes('UTC')) {
    return 'UTC';
  }
  return typeMeta?.aggs?.date_histogram?.[sourceField]?.time_zone ?? configuredTimeZone;
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DslQuery } from '@kbn/es-query';

export const createLastValueAggBucketScript = (key: string, field?: string) => {
  return {
    [key]: {
      bucket_script: {
        buckets_path: {
          last_value: `_${key}>last_value[${field}]`,
        },
        script: `params.last_value`,
      },
    },
  };
};

/** Drops the current period bucket when no document carries the field, so the bucket script never reads an empty top_metrics result. */
export const createLastValueAggBucketSelector = (key: string) => {
  return {
    [`_${key}_has_value`]: {
      bucket_selector: {
        buckets_path: {
          count: `_${key}>_count`,
        },
        script: 'params.count > 0',
      },
    },
  };
};

export const createLastValueAggBucket = (
  key: string,
  timeFieldName: string,
  field?: string,
  filterQuery?: DslQuery
) => {
  return {
    [`_${key}`]: {
      filter: {
        bool: {
          must: [
            {
              exists: {
                field,
              },
            },
            ...(filterQuery ? [filterQuery] : []),
          ],
        },
      },
      aggs: {
        last_value: {
          top_metrics: {
            metrics: { field },
            sort: { [timeFieldName]: 'desc' },
          },
        },
      },
    },
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment';
import { buildRangeFilter } from '@kbn/es-query';
import { bucketEnd, ianaTimeZoneOrUtc, toDslDateRounding } from '@kbn/es-date-rounding';
import type { IBucketDateHistogramAggConfig } from '../date_histogram';
import { dateHistogramInterval } from '../../utils';

export const createFilterDateHistogram = (
  agg: IBucketDateHistogramAggConfig,
  key: string | number
) => {
  const start = moment(key).valueOf();
  const interval = agg.buckets.getInterval();
  const rounding = toDslDateRounding(
    dateHistogramInterval(
      interval.expression,
      Boolean(agg.params.field?.fixedInterval?.length || interval.forceFixed)
    )
  );
  // End the bucket where Elasticsearch does, in the zone the buckets are aligned in (a field can
  // force UTC), so a bucket that a clock change shortens doesn't include the next one.
  const end = rounding
    ? bucketEnd(
        start,
        rounding,
        ianaTimeZoneOrUtc(agg.buckets.getTimeZone() ?? agg.aggConfigs.timeZone)
      )
    : moment.utc(start).add(interval).valueOf();

  return buildRangeFilter(
    agg.params.field,
    {
      gte: new Date(start).toISOString(),
      lt: new Date(end).toISOString(),
      format: 'strict_date_optional_time',
    },
    agg.getIndexPattern()
  );
};

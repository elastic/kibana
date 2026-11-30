/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment-timezone';
import { buildRangeFilter } from '@kbn/es-query';
import type { IBucketDateHistogramAggConfig } from '../date_histogram';

export const createFilterDateHistogram = (
  agg: IBucketDateHistogramAggConfig,
  key: string | number
) => {
  // Add the calendar interval in the zone the buckets are aligned in, which a field can force to UTC.
  const timeZone = agg.buckets.getTimeZone() ?? agg.aggConfigs.timeZone;
  // Elasticsearch also accepts fixed offsets such as +05:30, which Moment Timezone does not know as a zone.
  const start = moment.tz.zone(timeZone)
    ? moment.tz(key, timeZone)
    : moment.utc(key).utcOffset(timeZone);
  const interval = agg.buckets.getInterval();

  return buildRangeFilter(
    agg.params.field,
    {
      gte: start.toISOString(),
      lt: start.add(interval).toISOString(),
      format: 'strict_date_optional_time',
    },
    agg.getIndexPattern()
  );
};

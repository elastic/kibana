/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import qs from 'query-string';
import { DIGITAL_EXPERIENCE_FEATURE_ID } from '../../../common/feature';
import { APPLICATION_SOURCE, APPLICATION_TYPE } from '../../../common/application_source';
import { getSloBreachLink } from '../../../common/slo_templates';
import type { TimeRange } from '../../hooks/use_time_range';
import type { DigitalExperienceSlo } from './slo_items';

/**
 * The path, in the app, of what an SLO counted as bad: the samples over a vital's threshold, the
 * errors, or the sessions with an error, frustration or crash, over the time range of the view.
 */
export const getSloBreachPath = (slo: DigitalExperienceSlo, timeRange: TimeRange): string => {
  const { tab, params } = getSloBreachLink({
    templateId: slo.templateId,
    threshold: slo.threshold ?? undefined,
    pageUrl: slo.pageUrl ?? undefined,
  });
  const application = `/${encodeURIComponent(slo.serviceName)}`;
  const query = qs.stringify({
    ...params,
    rangeFrom: timeRange.rangeFrom,
    rangeTo: timeRange.rangeTo,
    source: APPLICATION_SOURCE.otel,
    ...(slo.templateId === 'crash_free_sessions'
      ? { applicationType: APPLICATION_TYPE.mobile }
      : {}),
  });
  return `${tab === 'overview' ? application : `${application}/${tab}`}?${query}`;
};

export const SLO_BREACH_APP_ID = DIGITAL_EXPERIENCE_FEATURE_ID;

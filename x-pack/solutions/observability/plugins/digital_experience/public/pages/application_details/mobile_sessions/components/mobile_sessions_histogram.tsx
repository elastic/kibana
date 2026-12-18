/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import type { MobileSessionsHistogramResponse } from '../../../../../common/mobile/sessions';
import type { TimeRangeSelect } from '../../../../utils/brush_time_range';
import {
  SessionsOverTimeChart,
  issueLegendLabel,
} from '../../../sessions/components/sessions_histogram';
import type { MobileSessionIssueFilter } from '../hooks/use_mobile_sessions_query';

const ISSUE_LABELS: Record<MobileSessionIssueFilter, string> = {
  crashes: i18n.translate('xpack.digitalExperience.mobileSessions.chart.crashes', {
    defaultMessage: 'crashes',
  }),
  freezes: i18n.translate('xpack.digitalExperience.mobileSessions.chart.freezes', {
    defaultMessage: 'ANRs or hangs',
  }),
  errors: i18n.translate('xpack.digitalExperience.mobileSessions.chart.errors', {
    defaultMessage: 'errors',
  }),
  failedRequests: i18n.translate('xpack.digitalExperience.mobileSessions.chart.failedRequests', {
    defaultMessage: 'failed requests',
  }),
};

const DEFAULT_ISSUES_LABEL = i18n.translate(
  'xpack.digitalExperience.mobileSessions.chart.defaultIssues',
  { defaultMessage: 'With crashes, ANR/hangs, errors, or failed requests' }
);

/** The web Sessions tab's chart of sessions over time, with the issues of a mobile session. */
export function MobileSessionsHistogram({
  selected,
  ...chart
}: {
  histogram: MobileSessionsHistogramResponse | undefined;
  selected: readonly MobileSessionIssueFilter[];
  isLoading: boolean;
  error?: Error;
  onRetry: () => void;
  isCollapsed: boolean;
  onToggle: () => void;
  onTimeRangeSelect: TimeRangeSelect;
}) {
  return (
    <SessionsOverTimeChart
      {...chart}
      issueLabel={issueLegendLabel(selected, ISSUE_LABELS, DEFAULT_ISSUES_LABEL)}
      data-test-subj="digitalExperienceMobileSessionsChart"
    />
  );
}

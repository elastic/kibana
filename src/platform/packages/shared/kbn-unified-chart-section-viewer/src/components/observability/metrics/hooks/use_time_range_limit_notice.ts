/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useEffect } from 'react';
import { useExternalServices } from '../../../../context/external_services';
import { useTelemetry } from '../../../../context/ebt_telemetry_context';
import type { UnifiedMetricsGridProps } from '../../../../types';
import type { MetricsTimeRangeLimitEvent } from '../telemetry';

const getTimeRangeLimitNotice = ({
  timeRangeLimitPeriod,
  hasMetrics,
  hasSearchResults,
}: {
  timeRangeLimitPeriod?: string;
  hasMetrics: boolean;
  hasSearchResults: boolean;
}): MetricsTimeRangeLimitEvent['notice'] | undefined => {
  if (!timeRangeLimitPeriod) {
    return undefined;
  }
  if (hasMetrics) {
    return 'icon';
  }
  if (hasSearchResults) {
    return 'message';
  }
  return undefined;
};

export const useTimeRangeLimitNotice = ({
  timeRangeLimitPeriod,
  hasMetrics,
  hasSearchResults,
  isComponentVisible,
  isTabSelected,
  loadedFetchParams,
}: {
  timeRangeLimitPeriod?: string;
  hasMetrics: boolean;
  hasSearchResults: boolean;
  isComponentVisible: boolean;
  isTabSelected: boolean;
  loadedFetchParams?: UnifiedMetricsGridProps['fetchParams'];
}) => {
  const notice = getTimeRangeLimitNotice({ timeRangeLimitPeriod, hasMetrics, hasSearchResults });
  const { trackTimeRangeLimit } = useTelemetry();
  const learnMoreHref =
    useExternalServices()?.docLinks?.links.query.queryESQLMetricsInfoMaxTimeRange;

  useEffect(() => {
    if (!isComponentVisible || !isTabSelected || !notice) {
      return;
    }
    trackTimeRangeLimit({ notice, action: 'shown' });
  }, [isComponentVisible, isTabSelected, notice, loadedFetchParams, trackTimeRangeLimit]);

  const onLearnMoreClick = useCallback(() => {
    if (!notice) {
      return;
    }
    trackTimeRangeLimit({ notice, action: 'learn_more' });
  }, [notice, trackTimeRangeLimit]);

  return { notice, learnMoreHref, onLearnMoreClick };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import {
  mobileCrashesDiscoverEsql,
  mobilePanelDiscoverEsql,
} from '../../../../common/mobile/discover';
import type { MobileApplicationTabId } from '../../../../common/types/applications';
import { useDiscoverHref } from '../../../hooks/use_discover_href';
import { useEnvironment } from '../../../hooks/use_environment';
import { useIndices } from '../../../hooks/use_indices';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useTimeRange } from '../../../hooks/use_time_range';

/**
 * The Discover link of a mobile application's tab, `undefined` without access to Discover. Built
 * from the URL's filters and time range, so it always matches what the tab shows: the Crashes
 * tab's lists its crashes, or freezes, by when they happened and the release that crashed.
 */
export const useMobileDiscoverHref = (
  serviceName: string,
  tab: MobileApplicationTabId
): string | undefined => {
  const { timeRange } = useTimeRange();
  const { environment } = useEnvironment();
  const { indices, isLoading: isIndicesLoading } = useIndices();
  const { value: osName } = useQueryParam('osName');
  const { value: release } = useQueryParam('release');
  const { value: crashKind } = useQueryParam('crashKind');

  // No link until the indices are known, so it never reads this cluster alone.
  const esql = useMemo(() => {
    if (isIndicesLoading) {
      return undefined;
    }
    const filters = { serviceName, osName, release };
    return tab === 'crashes'
      ? mobileCrashesDiscoverEsql(filters, { environment, kind: crashKind, indices })
      : mobilePanelDiscoverEsql(filters, { environment, indices });
  }, [tab, serviceName, osName, release, environment, crashKind, indices, isIndicesLoading]);
  // The range as the URL has it, so Discover resolves "now" when the link is opened.
  const discoverTimeRange = useMemo(
    () => ({ from: timeRange.rangeFrom, to: timeRange.rangeTo }),
    [timeRange.rangeFrom, timeRange.rangeTo]
  );
  return useDiscoverHref(esql, discoverTimeRange);
};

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
import { useQueryParam } from '../../../hooks/use_query_param';
import { useTimeRange } from '../../../hooks/use_time_range';

/**
 * The Discover link of a mobile application's tab, `undefined` without access to Discover. Built
 * from the URL's filters and time range, so it matches what the tab shows: the Crashes tab's lists
 * its crashes, or freezes, by when they happened and the release that crashed. It reads this
 * cluster's events: the mobile views read the selected clusters' summaries, but Discover is not
 * opened across them yet.
 */
export const useMobileDiscoverHref = (
  serviceName: string,
  tab: MobileApplicationTabId
): string | undefined => {
  const { timeRange } = useTimeRange();
  const { environment } = useEnvironment();
  const { value: osName } = useQueryParam('osName');
  const { value: release } = useQueryParam('release');
  const { value: crashKind } = useQueryParam('crashKind');

  const esql = useMemo(() => {
    const filters = { serviceName, osName, release };
    return tab === 'crashes'
      ? mobileCrashesDiscoverEsql(filters, { environment, kind: crashKind })
      : mobilePanelDiscoverEsql(filters, { environment });
  }, [tab, serviceName, osName, release, environment, crashKind]);
  // The range as the URL has it, so Discover resolves "now" when the link is opened.
  const discoverTimeRange = useMemo(
    () => ({ from: timeRange.rangeFrom, to: timeRange.rangeTo }),
    [timeRange.rangeFrom, timeRange.rangeTo]
  );
  return useDiscoverHref(esql, discoverTimeRange);
};

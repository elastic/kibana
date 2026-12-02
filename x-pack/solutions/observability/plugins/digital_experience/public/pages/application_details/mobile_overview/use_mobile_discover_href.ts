/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import {
  mobileCrashesDiscoverEsql,
  mobileFreezesDiscoverEsql,
  mobilePanelDiscoverEsql,
} from '../../../../common/mobile/discover';
import { FREEZE_KINDS, type FreezeKind } from '../../../../common/mobile/fields';
import type { MobilePanelFilters } from '../../../../common/mobile/filters';
import type { MobileApplicationTabId } from '../../../../common/types/applications';
import { useDiscoverHref, useDiscoverHrefOf } from '../../../hooks/use_discover_href';
import { useEnvironment } from '../../../hooks/use_environment';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useTimeRange } from '../../../hooks/use_time_range';

/** The filters, environment and time range of the URL, which every Discover link of the page opens. */
const useMobileDiscoverScope = (serviceName: string) => {
  const { timeRange } = useTimeRange();
  const { environment } = useEnvironment();
  const { value: osName } = useQueryParam('osName');
  const { value: release } = useQueryParam('release');

  const filters = useMemo<MobilePanelFilters>(
    () => ({ serviceName, osName, release }),
    [serviceName, osName, release]
  );
  // The range as the URL has it, so Discover resolves "now" when the link is opened.
  const discoverTimeRange = useMemo(
    () => ({ from: timeRange.rangeFrom, to: timeRange.rangeTo }),
    [timeRange.rangeFrom, timeRange.rangeTo]
  );
  return { filters, environment, discoverTimeRange };
};

/**
 * The Discover link of a mobile application's tab, `undefined` without access to Discover. Built
 * from the URL's filters and time range, so it always matches what the tab shows: the Crashes
 * tab's lists its crashes, or freezes, by when they happened and the release that crashed.
 */
export const useMobileDiscoverHref = (
  serviceName: string,
  tab: MobileApplicationTabId
): string | undefined => {
  const { filters, environment, discoverTimeRange } = useMobileDiscoverScope(serviceName);
  const { value: crashKind } = useQueryParam('crashKind');

  const esql = useMemo(
    () =>
      tab === 'crashes'
        ? mobileCrashesDiscoverEsql(filters, { environment, kind: crashKind })
        : mobilePanelDiscoverEsql(filters, { environment }),
    [tab, filters, environment, crashKind]
  );
  return useDiscoverHref(esql, discoverTimeRange);
};

export type MobileFreezesDiscoverHrefs = Readonly<Record<FreezeKind, string | undefined>>;

/**
 * The Discover link of each Stability panel, its freezes of one kind, each `undefined` without
 * access to Discover. Built from the URL as `useMobileDiscoverHref`, so it matches the panel.
 */
export const useMobileFreezesDiscoverHrefs = (serviceName: string): MobileFreezesDiscoverHrefs => {
  const { filters, environment, discoverTimeRange } = useMobileDiscoverScope(serviceName);
  const hrefOf = useDiscoverHrefOf(discoverTimeRange);

  return useMemo(() => {
    const hrefFor = (kind: FreezeKind) =>
      hrefOf(mobileFreezesDiscoverEsql(filters, { environment }, kind));
    return { anr: hrefFor(FREEZE_KINDS.anr), hang: hrefFor(FREEZE_KINDS.hang) };
  }, [hrefOf, filters, environment]);
};

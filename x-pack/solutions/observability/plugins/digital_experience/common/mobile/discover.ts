/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { resolveClusterIndices, toSources } from '../indices';
import { OTEL_TRACES_INDEX } from '../otel_data';
import type { MobileApplicationTabId } from '../types/applications';
import { crashEventsInDiscoverRange, type CrashGroupKind } from './crash_groups';
import { mobilePanelCrashedQuery } from './crash_rate';
import { mobileDocuments } from './documents';
import { withEnvironment, type MobilePanelFilters } from './filters';
import { mobileColumn, resultColumn } from './fields';
import { mobileHttpRequests } from './network';
import { mobileSessionDocuments } from './session_events';

/**
 * Discover fills `?_tstart` and `?_tend` with its time range. Its own time filter includes the
 * end, so this keeps the panel's `[start, end)`.
 */
const inDiscoverTimeRange = () => esql.exp`@timestamp >= ?_tstart AND @timestamp < ?_tend`;

/** Options every tab's Discover query takes. */
interface DiscoverOptions {
  environment?: string;
  /**
   * The cross-project search routing the view read with, written as `SET project_routing`, which
   * Discover reads from the query instead of restoring its own picker's.
   */
  projectRouting?: string;
}

/** `query` as Discover opens it: its values written into the text, routed as the view was. */
const printForDiscover = (query: ComposerQuery, projectRouting: string | undefined): string =>
  (projectRouting ? query.addSetCommand('project_routing', projectRouting) : query)
    .inlineParams()
    .print('pipe-multiline');

/**
 * The ES|QL that Discover opens for a panel: the events behind it, newest first, with every filter
 * (the environment included) and the values written into the text, as a Discover link takes no
 * params. Events rather than aggregates, so each crash, exception and its stack trace can be read.
 * A crash is on the release and OS version filters by what crashed, as the summaries count it.
 */
export const mobilePanelDiscoverEsql = (
  filters: MobilePanelFilters,
  { environment, projectRouting }: DiscoverOptions
): string =>
  printForDiscover(
    withEnvironment(mobilePanelCrashedQuery(filters), environment)
      .pipe`WHERE ${inDiscoverTimeRange()}`.pipe`SORT @timestamp DESC`,
    projectRouting
  );

/**
 * The ES|QL that Discover opens for the Crashes tab: the crashes, or freezes, it lists, by when
 * they happened and the release that crashed, newest first, with the values written into the text,
 * over the tab's own time range.
 */
export const mobileCrashesDiscoverEsql = (
  filters: MobilePanelFilters,
  { environment, kind, projectRouting }: DiscoverOptions & { kind?: CrashGroupKind }
): string =>
  printForDiscover(
    withEnvironment(crashEventsInDiscoverRange(filters, kind), environment)
      .pipe`SORT ${resultColumn('crashTime')} DESC`,
    projectRouting
  );

/**
 * The ES|QL that Discover opens for the Network tab: the span of each HTTP request it counts, with
 * their method, host, endpoint and failure classes, newest first, over Discover's time range, with
 * the values written into the text. It reads this cluster's traces, as Discover's other links do,
 * and the tab's KQL query, which is on the same span fields. Spans, not requests: a span the SDK
 * exported twice is listed twice, where the tab counts it once; one without a span id is left out,
 * as the tab can't count it.
 */
export const mobileNetworkDiscoverEsql = (
  filters: MobilePanelFilters,
  { environment, projectRouting, kuery }: DiscoverOptions & { kuery?: string }
): string =>
  printForDiscover(
    mobileHttpRequests(filters, { environment, indices: [OTEL_TRACES_INDEX], kuery })
      .pipe`WHERE ${mobileColumn('spanId')} IS NOT NULL AND ${inDiscoverTimeRange()}`
      .pipe`SORT @timestamp DESC`,
    projectRouting
  );

/**
 * The ES|QL that Discover opens for a mobile application's tab. The switch is exhaustive, so a new
 * tab fails the type check until it picks its query.
 */
export const mobileTabDiscoverEsql = (
  tab: MobileApplicationTabId,
  filters: MobilePanelFilters,
  {
    environment,
    crashKind,
    projectRouting,
    networkKuery,
  }: DiscoverOptions & { crashKind?: CrashGroupKind; networkKuery?: string }
): string => {
  switch (tab) {
    case 'crashes':
      return mobileCrashesDiscoverEsql(filters, { environment, kind: crashKind, projectRouting });
    case 'network':
      return mobileNetworkDiscoverEsql(filters, {
        environment,
        projectRouting,
        kuery: networkKuery,
      });
    case 'overview':
    case 'sessions':
    case 'alerts':
      return mobilePanelDiscoverEsql(filters, { environment, projectRouting });
  }
};

/**
 * The ES|QL that Discover opens for a mobile session: its events, oldest first, scoped to the
 * session's originating cluster when remote (or local indices otherwise).
 */
export const mobileSessionDiscoverEsql = ({
  serviceName,
  sessionId,
  cluster,
  projectRouting,
}: {
  serviceName: string;
  sessionId: string;
  cluster?: string | null;
  projectRouting?: string;
}): string => {
  const sessionIndices = resolveClusterIndices(cluster ?? undefined);
  return printForDiscover(
    mobileSessionDocuments(
      { serviceName, sessionId },
      mobileDocuments({
        indices: [...toSources(sessionIndices.traces), ...toSources(sessionIndices.logs)],
      })
    ).pipe`SORT @timestamp ASC`,
    projectRouting
  );
};

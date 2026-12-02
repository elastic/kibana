/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import { OTEL_LOGS_INDEX } from '../otel_data';
import { crashEventsInDiscoverRange, type CrashGroupKind } from './crash_groups';
import { mobileDocuments } from './documents';
import { mobilePanelQuery, withEnvironment, type MobilePanelFilters } from './filters';
import { resultColumn, type FreezeKind } from './fields';
import { isFreezeOfKind } from './freezes';
import { mobileSessionDocuments } from './session_events';

/**
 * Discover fills `?_tstart` and `?_tend` with its time range. Its own time filter includes the
 * end, so this keeps the panel's `[start, end)`.
 */
const inDiscoverTimeRange = () => esql.exp`@timestamp >= ?_tstart AND @timestamp < ?_tend`;

/**
 * The ES|QL that Discover opens for a panel: the events behind it, newest first, with every filter
 * (the environment included) and the values written into the text, as a Discover link takes no
 * params. Events rather than aggregates, so each crash, exception and its stack trace can be read.
 */
export const mobilePanelDiscoverEsql = (
  filters: MobilePanelFilters,
  { environment }: { environment?: string }
): string =>
  withEnvironment(mobilePanelQuery(filters), environment).pipe`WHERE ${inDiscoverTimeRange()}`
    .pipe`SORT @timestamp DESC`
    .inlineParams()
    .print('pipe-multiline');

/**
 * The ES|QL that Discover opens for the Crashes tab: the crashes, or freezes, it lists, by when
 * they happened and the release that crashed, newest first, with the values written into the text,
 * over the tab's own time range.
 */
export const mobileCrashesDiscoverEsql = (
  filters: MobilePanelFilters,
  { environment, kind }: { environment?: string; kind?: CrashGroupKind }
): string =>
  withEnvironment(crashEventsInDiscoverRange(filters, kind), environment).pipe`SORT ${resultColumn(
    'crashTime'
  )} DESC`
    .inlineParams()
    .print('pipe-multiline');

/**
 * The ES|QL that Discover opens for a Stability panel: the freezes of its kind, newest first, from
 * the logs, with the panel's filters, environment and range, and the values written into the text.
 */
export const mobileFreezesDiscoverEsql = (
  filters: MobilePanelFilters,
  { environment }: { environment?: string },
  kind: FreezeKind
): string =>
  withEnvironment(
    mobilePanelQuery(filters, mobileDocuments({ indices: [OTEL_LOGS_INDEX] })),
    environment
  ).pipe`WHERE ${inDiscoverTimeRange()} AND ${isFreezeOfKind(kind)}`.pipe`SORT @timestamp DESC`
    .inlineParams()
    .print('pipe-multiline');

/**
 * The ES|QL that Discover opens for a crash's session: its events, oldest first, matched as the
 * crash's "Before the crash" matches them, with the values written into the text.
 */
export const mobileSessionDiscoverEsql = ({
  serviceName,
  sessionId,
}: {
  serviceName: string;
  sessionId: string;
}): string =>
  mobileSessionDocuments({ serviceName, sessionId }).pipe`SORT @timestamp ASC`
    .inlineParams()
    .print('pipe-multiline');

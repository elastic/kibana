/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { OTEL_EVENT_NAME } from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import { cleanedValue } from '../../../common/esql_values';
import { EVENT_NAVIGATION, EVENT_NAVIGATION_TIMING } from '../../../common/otel_data';
import { FILTER_SOURCE_FIELDS } from '../../../common/overview_filter_fields';
import {
  esqlDocumentConditions,
  esqlFilterEvals,
  esqlLogConditions,
} from '../../../common/overview_filters_esql';
import { SESSION_WEIGHT_COLUMN, sessionWeightEval } from '../../../common/session_sampling';
import { TOP_ROWS } from '../../../common/top_rows';
import type { JsErrorDetails, JsErrorTraffic } from '../../../common/types/errors';
import { runEsql } from '../../lib/esql';
import type { ApplicationSearch, ApplicationSearchParams } from '../application_tab_route';
import { errorsGroupsFilter, fingerprintedErrorDocuments } from '../errors/otel/errors_query';

const SAMPLE_SESSIONS = 3;
const dimensions = `browser_name = COALESCE(${FILTER_SOURCE_FIELDS.browser.map(cleanedValue).join(', ')}),
  app_version = COALESCE(${FILTER_SOURCE_FIELDS.appVersion.map(cleanedValue).join(', ')})`;
type QueryScope = Pick<ApplicationSearchParams, 'indices' | 'filters'>;
type AffectedVersion = Omit<JsErrorTraffic['versions'][number], 'pageViews'>;

interface ErrorDetailsRow {
  events: number;
  browser_name?: string | null;
  app_version?: string | null;
  first_seen?: string | null;
  session_id?: string | null;
  last_seen?: string | null;
}

interface TrafficRow {
  event_name: string;
  page_views: number;
  [column: `browser_${number}` | `version_${number}`]: number;
}

const errorDetailsQuery = (
  { indices, filters = {} }: QueryScope,
  fingerprint: string
): ComposerQuery => {
  return fingerprintedErrorDocuments(filters, indices.logs)
    .pipe`WHERE fingerprint == ${{ fingerprint }}`.pipe(
    `EVAL ${dimensions}, ${sessionWeightEval()}`
  ).pipe(`FORK
      (WHERE browser_name IS NOT NULL
       | STATS events = SUM(${SESSION_WEIGHT_COLUMN}) BY browser_name
       | SORT events DESC, browser_name
       | LIMIT ${TOP_ROWS})
      (WHERE app_version IS NOT NULL
       | STATS events = SUM(${SESSION_WEIGHT_COLUMN}), first_seen = MIN(@timestamp) BY app_version
       | SORT events DESC, app_version
       | LIMIT ${TOP_ROWS})
      (WHERE session_id IS NOT NULL
       | STATS events = TO_DOUBLE(COUNT(*)), last_seen = MAX(@timestamp),
           browser_name = LAST(browser_name, @timestamp) BY session_id
       | SORT last_seen DESC, session_id
       | LIMIT ${SAMPLE_SESSIONS})`)
    .pipe`SORT last_seen DESC NULLS LAST, session_id, events DESC, browser_name, app_version`
    .pipe`LIMIT ${2 * TOP_ROWS + SAMPLE_SESSIONS}`;
};

// Only count the group's top buckets. Navigation events need neither fingerprints nor a
// potentially high-cardinality split by every version the application reported.
const trafficQuery = (
  { indices, filters = {} }: QueryScope,
  browsers: JsErrorDetails['browsers'],
  versions: AffectedVersion[]
): ComposerQuery => {
  const events = [EVENT_NAVIGATION, EVENT_NAVIGATION_TIMING].map(escapeStringValue);
  const conditions = [
    `${OTEL_EVENT_NAME} IN (${events.join(', ')})`,
    ...esqlDocumentConditions(filters),
    ...esqlLogConditions(filters),
  ];
  const query = esql(`FROM ${indices.logs}`)
    .addSetCommand('unmapped_fields', 'nullify')
    .pipe(`EVAL ${[...esqlFilterEvals(filters), dimensions, sessionWeightEval()].join(', ')}`)
    .pipe(`WHERE ${conditions.join(' AND ')}`);
  const counts = [`page_views = SUM(${SESSION_WEIGHT_COLUMN})`];
  const countViews = (column: string, field: string, name: string) => {
    query.setParam(column, name);
    counts.push(`${column} = SUM(${SESSION_WEIGHT_COLUMN}) WHERE ${field} == ?${column}`);
  };
  browsers.forEach(({ name }, index) => countViews(`browser_${index}`, 'browser_name', name));
  versions.forEach(({ name }, index) => countViews(`version_${index}`, 'app_version', name));
  return query.pipe(`STATS ${counts.join(', ')} BY ${OTEL_EVENT_NAME}`).pipe`LIMIT 2`;
};

export const getErrorDetails = async (
  { esClient, ...search }: ApplicationSearch,
  fingerprint: string
): Promise<JsErrorDetails> => {
  const filter = errorsGroupsFilter(search);
  const rows = await runEsql<ErrorDetailsRow>(
    esClient,
    'get_digital_experience_otel_error_details',
    errorDetailsQuery(search, fingerprint),
    filter
  );
  const details: JsErrorDetails = { browsers: [], sampleSessions: [] };
  const versions: AffectedVersion[] = [];
  for (const {
    session_id: sessionId,
    browser_name: browser,
    app_version: version,
    first_seen: firstSeen,
    events: count,
    last_seen: lastSeen,
  } of rows) {
    if (sessionId && lastSeen) {
      details.sampleSessions.push({ sessionId, browser: browser ?? null, lastSeen, count });
    } else if (version && firstSeen) {
      versions.push({ name: version, firstSeen, count: Math.round(count) });
    } else if (browser) {
      details.browsers.push({ name: browser, count: Math.round(count) });
    }
  }
  if (!rows.length) {
    return details;
  }
  const traffic = await runEsql<TrafficRow>(
    esClient,
    'get_digital_experience_otel_error_traffic',
    trafficQuery(search, details.browsers, versions),
    filter
  );
  // Choose one source for the entire range, even if a bucket only has load events.
  const views =
    traffic.find((row) => row.event_name === EVENT_NAVIGATION) ??
    traffic.find((row) => row.event_name === EVENT_NAVIGATION_TIMING);
  if (views || versions.length) {
    details.traffic = {
      pageViews: Math.round(views?.page_views ?? 0),
      browsers: details.browsers.map(({ name }, index) => ({
        name,
        pageViews: Math.round(views?.[`browser_${index}`] ?? 0),
      })),
      versions: versions.map((version, index) => ({
        ...version,
        pageViews: Math.round(views?.[`version_${index}`] ?? 0),
      })),
    };
  }
  return details;
};

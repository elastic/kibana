/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComposerQuery } from '@elastic/esql';
import { cleanedValue } from '../../../common/esql_values';
import { FILTER_SOURCE_FIELDS } from '../../../common/overview_filter_fields';
import { TOP_ROWS } from '../../../common/top_rows';
import type { JsErrorDetails } from '../../../common/types/errors';
import { runEsql } from '../../lib/esql';
import type { ApplicationSearch, ApplicationSearchParams } from '../application_tab_route';
import { errorsGroupsFilter, fingerprintedErrorDocuments } from '../errors/otel/errors_query';

const SAMPLE_SESSIONS = 3;

interface ErrorDetailsRow {
  events: number;
  browser_name?: string | null;
  session_id?: string | null;
  last_seen?: string | null;
}

const errorDetailsQuery = (
  { indices, filters = {} }: Pick<ApplicationSearchParams, 'indices' | 'filters'>,
  fingerprint: string
): ComposerQuery => {
  const browser = `COALESCE(${FILTER_SOURCE_FIELDS.browser.map(cleanedValue).join(', ')})`;
  return fingerprintedErrorDocuments(filters, indices.logs)
    .pipe`WHERE fingerprint == ${{ fingerprint }}`.pipe(`EVAL browser_name = ${browser}`).pipe(`FORK
      (WHERE browser_name IS NOT NULL
       | STATS events = COUNT(*) BY browser_name
       | SORT events DESC, browser_name
       | LIMIT ${TOP_ROWS})
      (WHERE session_id IS NOT NULL
       | STATS events = COUNT(*), last_seen = MAX(@timestamp),
           browser_name = LAST(browser_name, @timestamp) BY session_id
       | SORT last_seen DESC, session_id
       | LIMIT ${SAMPLE_SESSIONS})`)
    .pipe`SORT last_seen DESC NULLS LAST, session_id, events DESC, browser_name`
    .pipe`LIMIT ${TOP_ROWS + SAMPLE_SESSIONS}`;
};

export const getErrorDetails = async (
  { esClient, ...search }: ApplicationSearch,
  fingerprint: string
): Promise<JsErrorDetails> => {
  const rows = await runEsql<ErrorDetailsRow>(
    esClient,
    'get_digital_experience_otel_error_details',
    errorDetailsQuery(search, fingerprint),
    errorsGroupsFilter(search)
  );
  const details: JsErrorDetails = { browsers: [], sampleSessions: [] };
  for (const {
    session_id: sessionId,
    browser_name: browser,
    events: count,
    last_seen: lastSeen,
  } of rows) {
    if (sessionId && lastSeen) {
      details.sampleSessions.push({ sessionId, browser: browser ?? null, lastSeen, count });
    } else if (browser) {
      details.browsers.push({ name: browser, count });
    }
  }
  return details;
};

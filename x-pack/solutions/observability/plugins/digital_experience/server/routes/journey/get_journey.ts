/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  JOURNEY_DEFAULT_DEPTH,
  JOURNEY_DEFAULT_PAGES_PER_STEP,
  computeJourney,
  entryPages,
  type JourneyResponse,
} from '../../../common/journey';
import { SOURCE_URL_TEMPLATE_FIELD } from '../../../common/otel_source_fields';
import { pickerEnvironments } from '../../lib/otel/environments';
import type { ApplicationSearch } from '../application_tab_route';
import { JOURNEY_SESSIONS_SPAN_NAME } from './constants';
import { journeySessionsSearch } from './search_requests';
import { toJourneyPages, toJourneySessions } from './to_journey_sessions';

/**
 * The paths users take through an EDOT Browser application from a page: the one asked for, or the
 * page most sessions open with. Each step shows the pages users go to next, and how many leave.
 */
export const getJourney = async ({
  esClient,
  startPage,
  depth = JOURNEY_DEFAULT_DEPTH,
  pagesPerStep = JOURNEY_DEFAULT_PAGES_PER_STEP,
  ...searchParams
}: ApplicationSearch & {
  startPage?: string;
  depth?: number;
  pagesPerStep?: number;
}): Promise<JourneyResponse> => {
  const { aggregations } = await esClient.search(
    JOURNEY_SESSIONS_SPAN_NAME,
    journeySessionsSearch(searchParams)
  );
  const inEnvironment = aggregations?.inEnvironment;
  const sessions = toJourneySessions(
    inEnvironment?.sessions.buckets ?? [],
    SOURCE_URL_TEMPLATE_FIELD
  );
  const selected = startPage ?? entryPages(sessions)[0]?.page ?? null;

  return {
    serviceName: searchParams.serviceName,
    environments: pickerEnvironments(aggregations),
    pages: toJourneyPages(inEnvironment?.pages.buckets ?? []),
    startPage: selected,
    journey: selected ? computeJourney(sessions, { startPage: selected, depth, pagesPerStep }) : null,
    sessions: sessions.length,
    truncated: (inEnvironment?.sessions.sum_other_doc_count ?? 0) > 0,
  };
};

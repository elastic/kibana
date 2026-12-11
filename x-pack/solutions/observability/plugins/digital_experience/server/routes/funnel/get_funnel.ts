/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { computeFunnel, FUNNEL_MIN_STEPS, type FunnelResponse, type FunnelStepDef } from '../../../common/funnel';
import { pickerEnvironments } from '../../lib/otel/environments';
import type { ApplicationSearch } from '../application_tab_route';
import { FUNNEL_PAGES_SPAN_NAME, FUNNEL_SESSIONS_SPAN_NAME } from './constants';
import { funnelPagesSearch, funnelSessionsSearch } from './search_requests';
import { toFunnelPages, toFunnelSessions } from './to_funnel_sessions';

/**
 * The conversion funnel of an EDOT Browser application: the sessions that did each step in order,
 * where the others stopped, and how long the ones that went on took between steps. The pages and
 * environments are answered whether or not there are steps to compute.
 */
export const getFunnel = async ({
  esClient,
  steps,
  ...searchParams
}: ApplicationSearch & { steps: FunnelStepDef[] }): Promise<FunnelResponse> => {
  const computable = steps.length >= FUNNEL_MIN_STEPS;
  const [{ aggregations: overview }, sessionsResponse] = await Promise.all([
    esClient.search(FUNNEL_PAGES_SPAN_NAME, funnelPagesSearch(searchParams)),
    computable
      ? esClient.search(FUNNEL_SESSIONS_SPAN_NAME, funnelSessionsSearch({ ...searchParams, steps }))
      : undefined,
  ]);

  const sessions = sessionsResponse?.aggregations;
  const buckets = sessions?.sessions.buckets ?? [];
  return {
    serviceName: searchParams.serviceName,
    environments: pickerEnvironments(overview),
    pages: toFunnelPages(overview?.inEnvironment.pages.buckets ?? []),
    sessions: sessions?.sessionCount.value ?? 0,
    truncated: (sessions?.sessions.sum_other_doc_count ?? 0) > 0,
    ...computeFunnel(toFunnelSessions(buckets), computable ? steps : []),
  };
};

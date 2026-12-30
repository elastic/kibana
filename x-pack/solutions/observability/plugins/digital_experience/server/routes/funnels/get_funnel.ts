/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { identifiedShare } from '../../../common/analysis/identity';
import type {
  ApplicationFunnelResponse,
  FunnelDefinition,
  FunnelStepResult,
} from '../../../common/funnels';
import { runEsql, searchFilter } from '../../lib/esql';
import type { ApplicationSearch } from '../application_tab_route';
import { funnelColumn, funnelIdentityColumn, funnelQuery, type FunnelRow } from './funnel_query';

export const FUNNEL_SPAN_NAME = 'get_funnel';

const countOf = (row: FunnelRow, column: string): number => row[column] ?? 0;

const ratio = (part: number, whole: number): number => (whole > 0 ? part / whole : 0);

/** The results of each step from the row of `funnelQuery`. */
export const toFunnelSteps = (row: FunnelRow, { steps }: FunnelDefinition): FunnelStepResult[] => {
  const first = countOf(row, funnelColumn('reached', 0));
  return steps.map(({ id }, index) => {
    const reached = countOf(row, funnelColumn('reached', index));
    const previous = index > 0 ? countOf(row, funnelColumn('reached', index - 1)) : reached;
    return {
      id,
      reached,
      sessions: countOf(row, funnelColumn('sessions', index)),
      conversionFromFirst: ratio(reached, first),
      conversionFromPrevious: index > 0 ? ratio(reached, previous) : 1,
      dropOff: previous - reached,
      medianMs: index > 0 ? (row[funnelColumn('median', index)] ?? null) : null,
      p90Ms: index > 0 ? (row[funnelColumn('p90', index)] ?? null) : null,
    };
  });
};

/**
 * The share of the counted identities that are not just a session. A count of the values of an
 * attribute is not about sessions, so all of them count.
 */
const identifiedShareOf = (row: FunnelRow, definition: FunnelDefinition): number =>
  definition.countBy.type === 'attribute'
    ? 1
    : identifiedShare({
        user: countOf(row, funnelIdentityColumn('user')),
        anonymous: countOf(row, funnelIdentityColumn('anonymous')),
        session: countOf(row, funnelIdentityColumn('session')),
      });

/**
 * How many sessions, people or attribute values got to each step of a funnel in order, and how long
 * it took. The counts are exact: every event of the period is read.
 */
export const getFunnel = async (
  search: ApplicationSearch,
  definition: FunnelDefinition
): Promise<ApplicationFunnelResponse> => {
  const { esClient, serviceName, filters, indices } = search;
  const [row = {}] = await runEsql<FunnelRow>(
    esClient,
    FUNNEL_SPAN_NAME,
    funnelQuery({ serviceName, filters, indices, definition }),
    searchFilter(search)
  );
  return {
    serviceName,
    countBy: definition.countBy,
    steps: toFunnelSteps(row, definition),
    identifiedShare: identifiedShareOf(row, definition),
    sampling: { rate: 1, sampled: false, key: 'identity' },
  };
};

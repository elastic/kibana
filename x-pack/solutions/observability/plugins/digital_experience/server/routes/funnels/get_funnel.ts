/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { identifiedShare } from '../../../common/analysis/identity';
import {
  estimateOf,
  PROBE_SLICE,
  sliceFor,
  type SessionSlice,
} from '../../../common/analysis/sampling';
import {
  DEFAULT_FUNNEL_MAX_IDENTITIES,
  type ApplicationFunnelResponse,
  type FunnelDefinition,
  type FunnelStepResult,
} from '../../../common/funnels';
import { runEsql, searchFilter } from '../../lib/esql';
import type { ApplicationSearch } from '../application_tab_route';
import {
  funnelColumn,
  funnelIdentityColumn,
  funnelProbeQuery,
  funnelQuery,
  type FunnelRow,
} from './funnel_query';

export const FUNNEL_SPAN_NAME = 'get_funnel';
/** Added to the span name of the read of how many identities the funnel's events have. */
export const FUNNEL_PROBE_SPAN_SUFFIX = '_identities_probe';

const countOf = (row: FunnelRow, column: string): number => row[column] ?? 0;

const ratio = (part: number, whole: number): number => (whole > 0 ? part / whole : 0);

/** How a read of a funnel is made, which is not part of what the funnel is. */
export interface FunnelReadOptions {
  /**
   * The most identities a read counts exactly. Above it a deterministic share of them is read and
   * the counts estimated from it. Defaults to `DEFAULT_FUNNEL_MAX_IDENTITIES`.
   */
  maxIdentities?: number;
}

/**
 * The results of each step from the row of `funnelQuery`, its counts estimated from the `slice`
 * they were read from, if any.
 */
export const toFunnelSteps = (
  row: FunnelRow,
  { steps }: FunnelDefinition,
  slice?: SessionSlice
): FunnelStepResult[] => {
  const estimated = (column: string): number =>
    slice ? estimateOf(countOf(row, column), slice.share) : countOf(row, column);
  const first = estimated(funnelColumn('reached', 0));
  return steps.map(({ id }, index) => {
    const reached = estimated(funnelColumn('reached', index));
    const previous = index > 0 ? estimated(funnelColumn('reached', index - 1)) : reached;
    return {
      id,
      reached,
      sessions: estimated(funnelColumn('sessions', index)),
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
 * The slice of the identities a read takes, judged from how many there are in `PROBE_SLICE`: none
 * (every identity) when there are no more than `maxIdentities`.
 */
const readSlice = async (
  search: ApplicationSearch,
  definition: FunnelDefinition,
  maxIdentities: number
): Promise<SessionSlice | undefined> => {
  const { esClient, serviceName, filters, indices } = search;
  const [probe] = await runEsql<{ identities: number | null }>(
    esClient,
    `${FUNNEL_SPAN_NAME}${FUNNEL_PROBE_SPAN_SUFFIX}`,
    funnelProbeQuery({ serviceName, filters, indices, definition, slice: PROBE_SLICE }),
    searchFilter(search)
  );
  return sliceFor(probe?.identities ?? 0, maxIdentities);
};

/**
 * How many sessions, people or attribute values got to each step of a funnel in order, and how long
 * it took. The counts are exact up to `maxIdentities` identities; above it they are estimated from
 * a deterministic share of the identities, whole, so that none has its events cut apart.
 */
export const getFunnel = async (
  search: ApplicationSearch,
  definition: FunnelDefinition,
  { maxIdentities = DEFAULT_FUNNEL_MAX_IDENTITIES }: FunnelReadOptions = {}
): Promise<ApplicationFunnelResponse> => {
  const { esClient, serviceName, filters, indices } = search;
  const slice = await readSlice(search, definition, maxIdentities);
  const [row = {}] = await runEsql<FunnelRow>(
    esClient,
    FUNNEL_SPAN_NAME,
    funnelQuery({ serviceName, filters, indices, definition, slice }),
    searchFilter(search)
  );
  return {
    serviceName,
    countBy: definition.countBy,
    steps: toFunnelSteps(row, definition, slice),
    identifiedShare: identifiedShareOf(row, definition),
    sampling: { rate: slice?.share ?? 1, sampled: slice !== undefined, key: 'identity' },
  };
};

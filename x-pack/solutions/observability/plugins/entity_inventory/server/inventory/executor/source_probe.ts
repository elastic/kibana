/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { buildProbeQuery, probeKeptFields } from '../generator';
import type { GeneratedQuery, SourceProbe } from '../generator';
import { partialProbeReason } from '../reasons';
import { toErrorDetail } from './errors/source_error';
import { executeEsql } from './esql_client';
import type { EsqlQueryResult, EsqlStats } from './esql_client';

// The only question the executor asks Elasticsearch before the list queries. On purpose it makes
// no metadata calls (no resolve-index, `_has_privileges` or field capabilities) and never learns a
// concrete index name: Elasticsearch applies privileges and alias filters as it does for the list
// queries. Each half of the probe's `FORK` returns at most one row (probe_query.ts). Observed on
// Elasticsearch 9.7:
//
//   behind the pattern                               response
//   time series only                                 one row, `_index_mode` `time_series`
//   standard, or logsdb, only                        one row with that `_index_mode`
//   both                                             two rows
//   a wildcard matching nothing, or nothing the      no rows, `@timestamp` typed `null`, no error
//   user may read
//   only empty indices, or an alias whose filter     no rows, columns typed from the mappings
//   matches nothing
//   a standard index with documents but no           one row, `@timestamp` typed `null`
//   `@timestamp` mapping, alone
//   the same next to a time-series index             two rows, `@timestamp` typed `date`
//   a wildcard of which the user may read only the   the time-series row only; fields mapped only
//   time-series index                                in unreadable indices are typed `null`
//   a concrete standard index                        its row, no error
//   a concrete name that is missing or unreadable,   400 `verification_exception` "Unknown index"
//   on its own
//   a comma list with one missing concrete name      404 `index_not_found_exception`
//   a comma list with one unreadable concrete name,  403 `security_exception`
//   or a user with only metadata privileges
//
// Column types describe the whole pattern, not the half a row came from. A field with conflicting
// types across indices is typed `unsupported`, counters come back as `counter_long` and the like,
// and `@timestamp` over `date` and `date_nanos` is `date_nanos`; none of these is an error.
//
// So a `time_series` row gives the `TS` plan, a row of any other mode gives the `FROM` plan when
// `@timestamp` is not typed `null`, and no row gives no plan. Any thrown error is a failed probe,
// reported with Elasticsearch's own status and reason; the source then runs no plan. A partial
// response in which a half has no row fails too: the missing row does not prove there is nothing
// behind the pattern, and reading it so would silently drop a source.

type ProbeOutcome =
  | (SourceProbe & {
      failed: false;
      /** The kept fields, `@timestamp` included, whose column is typed `null`, in `KEEP` order. */
      unmappedFields: string[];
    })
  | { failed: true; status: number | null; reason: string };

/** How the probe query ran: its stats. */
export interface ProbeExecution {
  /** Null when the probe threw. */
  stats: EsqlStats | null;
  /** Null when the probe threw. */
  isPartial: boolean | null;
}

/**
 * What the probe found behind one pattern, or why it could not tell, the probe query sent and how
 * it ran.
 */
export type ProbeResult = ProbeOutcome & { query: GeneratedQuery; execution: ProbeExecution };

const TIMESTAMP_COLUMN = '@timestamp';
const INDEX_MODE_COLUMN = '_index_mode';
const TIME_SERIES_MODE = 'time_series';

// A column missing from the response is read as unmapped, like one typed `null`.
const isNullTyped = ({ columns }: EsqlQueryResult, name: string): boolean => {
  const column = columns.find((candidate) => candidate.name === name);
  return column === undefined || column.type === 'null';
};

const fromResponse = (result: EsqlQueryResult, fields: readonly string[]): ProbeOutcome => {
  const { rows, isPartial } = result;
  const modes = rows.map((row) => row[INDEX_MODE_COLUMN]);
  const hasTimeSeriesRow = modes.some((mode) => mode === TIME_SERIES_MODE);
  const hasOtherRow = modes.some((mode) => mode !== TIME_SERIES_MODE);
  if (isPartial && !(hasTimeSeriesRow && hasOtherRow)) {
    return { failed: true, status: null, reason: partialProbeReason() };
  }
  return {
    failed: false,
    hasTimeSeries: hasTimeSeriesRow,
    hasNonTimeSeries: hasOtherRow && !isNullTyped(result, TIMESTAMP_COLUMN),
    unmappedFields: probeKeptFields(fields).filter((field) => isNullTyped(result, field)),
  };
};

const fromError = (error: unknown): ProbeOutcome => {
  const { status, reason } = toErrorDetail(error);
  return { failed: true, status, reason };
};

const toExecution = (outcome: PromiseSettledResult<EsqlQueryResult>): ProbeExecution => {
  if (outcome.status === 'rejected') {
    return { stats: null, isPartial: null };
  }
  const { stats, isPartial } = outcome.value;
  return { stats, isPartial };
};

/** The plans a probe allows the sources of its pattern: none when it failed or is missing. */
export const toSourceProbe = (probe: ProbeResult | undefined): SourceProbe =>
  probe === undefined || probe.failed
    ? { hasTimeSeries: false, hasNonTimeSeries: false }
    : { hasTimeSeries: probe.hasTimeSeries, hasNonTimeSeries: probe.hasNonTimeSeries };

/**
 * Runs the probe once per pattern of `fieldsByPattern`, concurrently, each keeping its definition
 * fields, and tells for each which plans can return rows and which kept fields no readable index
 * maps, keeping the probe query it sent.
 */
export const probeSources = async (
  client: ElasticsearchClient,
  fieldsByPattern: ReadonlyMap<string, readonly string[]>,
  { signal }: { signal?: AbortSignal } = {}
): Promise<Map<string, ProbeResult>> => {
  const patterns = [...fieldsByPattern];
  // Build every probe before sending any, so a pattern that throws cannot leave earlier requests
  // in flight with no rejection handler.
  const probes = patterns.map(([pattern, fields]) => buildProbeQuery(pattern, fields));
  const settled = await Promise.allSettled(
    probes.map((probe) => executeEsql(client, probe, { signal }))
  );
  return new Map(
    patterns.map(([pattern, fields], position): [string, ProbeResult] => {
      const outcome = settled[position];
      return [
        pattern,
        {
          ...(outcome.status === 'fulfilled'
            ? fromResponse(outcome.value, fields)
            : fromError(outcome.reason)),
          query: probes[position],
          execution: toExecution(outcome),
        },
      ];
    })
  );
};

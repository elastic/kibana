/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import type { DestinationCollection, DestinationFailureCause } from '../unit_stats/client';
import { writesToThisCluster } from './read_failure_store_errors';
import type { FailureStoreError } from './read_failure_store_errors';
import { routesOf, sourceIdsOf } from './unit_wiring';

type UnitConfiguration = StreamsUnit.Configuration;
type Pipeline = UnitConfiguration['pipelines'][number];
type Liveness = StreamsUnit.HealthResponse['liveness'];
type AuthFailureCause = NonNullable<
  StreamsUnit.StatsDestinationResult['events']['failed']['authentication']['breakdown']
>[number];

export interface FailureCauseSummary {
  collection?: string;
  /** The error type the destination's exporter reported. */
  reason?: string;
  status_code?: number;
  outcome?: string;
  /** The data stream rejected the documents and kept them in its failure store. */
  kept_in_failure_store?: true;
  rate: string;
  /** Why the failure store of the collection took documents in the window. */
  failure_store_errors?: FailureStoreError[];
}

interface StatsValue {
  value: number | null;
  unit: string;
}
interface StatsRate extends StatsValue {
  time_unit: string;
}

/** What a number reads when the component reported nothing for it, which is not zero. */
export const NO_DATA = 'no data';

const MAX_FAILURE_CAUSES = 3;
const MAX_FAILED_STATUSES = 3;
const MAX_COLLECTIONS = 10;

type FailureStoreErrorsByDataStream = Record<string, FailureStoreError[]>;

export interface UnitStatsComponentRef {
  kind: 'source' | 'processor' | 'destination';
  id: string;
}

export type UnitStatsFindingCode =
  | 'unit_down'
  | 'no_heartbeat'
  | 'source_receives_nothing'
  | 'source_requests_failing'
  | 'processor_failing'
  | 'destination_refuses_credentials'
  | 'destination_failing'
  | 'nothing_reaches_destination';

export interface UnitStatsFinding {
  code: UnitStatsFindingCode;
  /** A `problem` loses or refuses data. A `note` explains numbers that could be mistaken for one. */
  severity: 'problem' | 'note';
  message: string;
  components: UnitStatsComponentRef[];
}

export interface SourceStatsSummary {
  id: string;
  name?: string;
  type: string;
  accepted: string;
  requests?: {
    rate: string;
    failed: string;
    failed_share: string;
    authentication: string;
    authorization: string;
    throttled: string;
    top_failed_statuses?: Array<{ status_code: number; rate: string }>;
  };
  error?: string;
}

export interface ProcessorStatsSummary {
  id: string;
  type: string;
  /** One entry per place the processor ran: a pipeline, or a rule of it counted from 0. */
  runs_in: Array<{
    pipeline_id: string;
    route_index?: number;
    incoming: string;
    failed: string;
    average_duration: string;
  }>;
  error?: string;
}

export interface DestinationStatsSummary {
  id: string;
  name?: string;
  type: string;
  received: string;
  received_total?: string;
  failed?: string;
  failed_share?: string;
  authentication_failures?: string;
  authorization_failures?: string;
  top_failure_causes?: FailureCauseSummary[];
  average_latency?: string;
  written_to?: DestinationCollection[];
  error?: string;
}

export interface UnitStatsSummary {
  findings: UnitStatsFinding[];
  /** Components whose failures are not known, so empty findings do not clear them. */
  no_failure_numbers: UnitStatsComponentRef[];
  sources: SourceStatsSummary[];
  processors: ProcessorStatsSummary[];
  destinations: DestinationStatsSummary[];
}

const round = (value: number): number => Number(value.toPrecision(3));

// Units are UCUM, where a counted thing is written in braces: `{item}`.
const unitName = (unit: string): string => unit.replace(/[{}]/g, '');

const formatValue = ({ value, unit }: StatsValue): string =>
  value === null ? NO_DATA : `${round(value)} ${unitName(unit)}`.trim();

const formatRate = ({ value, unit, time_unit: timeUnit }: StatsRate): string =>
  value === null ? NO_DATA : `${round(value)} ${unitName(unit)}/${timeUnit}`;

const formatPercentage = ({ value }: StatsValue): string =>
  value === null ? NO_DATA : `${round(value)}%`;

const isPositive = ({ value }: StatsValue): boolean => value !== null && value > 0;

const labelOf = ({ id, name }: { id: string; name?: string }): string =>
  name && name !== id ? `"${name}" (${id})` : `"${id}"`;

const reachableDestinationIds = (unit: UnitConfiguration, sourceId: string): Set<string> => {
  const pipelinesById = new Map(unit.pipelines.map((pipeline) => [pipeline.id, pipeline]));
  const visited = new Set<string>();
  const destinationIds = new Set<string>();

  const visit = (pipeline: Pipeline | undefined): void => {
    if (!pipeline || visited.has(pipeline.id)) {
      return;
    }
    visited.add(pipeline.id);
    for (const entry of pipeline.config) {
      if (entry.name === 'destinations') {
        entry.value.forEach((id) => destinationIds.add(id));
      }
    }
    for (const route of routesOf(pipeline)) {
      if ('pipelines' in route) {
        route.pipelines.forEach((id) => visit(pipelinesById.get(id)));
      } else {
        (route.destinations ?? []).forEach((id) => destinationIds.add(id));
      }
    }
  };

  unit.pipelines.filter((pipeline) => sourceIdsOf(pipeline).includes(sourceId)).forEach(visit);
  return destinationIds;
};

const summarizeSource = (
  source: UnitConfiguration['sources'][number],
  { events, requests, error }: StreamsUnit.StatsSourceResult
): SourceStatsSummary => {
  const failedStatuses = (requests?.failed.breakdown ?? []).slice(0, MAX_FAILED_STATUSES);
  return {
    id: source.id,
    ...(source.name ? { name: source.name } : {}),
    type: source.type,
    accepted: formatRate(events.accepted.rate),
    ...(requests && requests.rate.value !== null
      ? {
          requests: {
            rate: formatRate(requests.rate),
            failed: formatRate(requests.failed.rate),
            failed_share: formatPercentage(requests.failed.percentage),
            authentication: formatRate(requests.failed.authentication.rate),
            authorization: formatRate(requests.failed.authorization.rate),
            throttled: formatRate(requests.failed.throttled.rate),
            ...(failedStatuses.length > 0
              ? {
                  top_failed_statuses: failedStatuses.map(({ status_code: statusCode, rate }) => ({
                    status_code: statusCode,
                    rate: formatRate(rate),
                  })),
                }
              : {}),
          },
        }
      : {}),
    ...(error ? { error: error.reason } : {}),
  };
};

const summarizeProcessor = (
  processor: NonNullable<UnitConfiguration['processors']>[number],
  { instances, error }: StreamsUnit.StatsProcessorResult
): ProcessorStatsSummary => ({
  id: processor.id,
  type: processor.type,
  runs_in: instances.map(
    ({
      pipeline_id: pipelineId,
      route_index: routeIndex,
      events,
      processing_duration: duration,
    }) => ({
      pipeline_id: pipelineId,
      ...(routeIndex === null ? {} : { route_index: routeIndex }),
      incoming: formatRate(events.incoming.rate),
      failed: formatRate(events.failed.rate),
      average_duration: formatValue(duration.average),
    })
  ),
  ...(error ? { error: error.reason } : {}),
});

const summarizeAuthCause = ({
  collection,
  reason,
  rate,
}: AuthFailureCause): FailureCauseSummary => ({
  ...(collection ? { collection } : {}),
  ...(reason ? { reason } : {}),
  rate: formatRate(rate),
});

const summarizeCause = (
  {
    collection,
    reason,
    status_code: statusCode,
    outcome,
    kept_in_failure_store: keptInFailureStore,
    rate,
  }: DestinationFailureCause,
  failureStoreErrors: FailureStoreErrorsByDataStream | undefined
): FailureCauseSummary => {
  const errors =
    keptInFailureStore && collection !== null && failureStoreErrors
      ? failureStoreErrors[collection]
      : undefined;
  return {
    ...(collection ? { collection } : {}),
    ...(reason ? { reason } : {}),
    ...(statusCode === null ? {} : { status_code: statusCode }),
    ...(outcome ? { outcome } : {}),
    ...(keptInFailureStore ? { kept_in_failure_store: true as const } : {}),
    rate: formatRate(rate),
    ...(errors ? { failure_store_errors: errors } : {}),
  };
};

// The causes of all failures when they were read, or else those of the refused credentials,
// which come with the stats.
const topFailureCauses = (
  { failed }: StreamsUnit.StatsDestinationResult['events'],
  causes: DestinationFailureCause[] | undefined,
  failureStoreErrors: FailureStoreErrorsByDataStream | undefined
): FailureCauseSummary[] =>
  causes && causes.length > 0
    ? causes.slice(0, MAX_FAILURE_CAUSES).map((cause) => summarizeCause(cause, failureStoreErrors))
    : [...(failed.authentication.breakdown ?? []), ...(failed.authorization.breakdown ?? [])]
        .sort((left, right) => (right.rate.value ?? 0) - (left.rate.value ?? 0))
        .slice(0, MAX_FAILURE_CAUSES)
        .map(summarizeAuthCause);

const describeCause = ({
  collection,
  reason,
  status_code: statusCode,
  outcome,
  kept_in_failure_store: keptInFailureStore,
  rate,
  failure_store_errors: errors,
}: FailureCauseSummary): string => {
  const where = collection ? ` on "${collection}"` : '';
  if (keptInFailureStore) {
    const why = errors
      ? `: ${errors
          .map(({ type, example }) => (example ? `${type} (for example: ${example})` : type))
          .join('; ')}`
      : ', and why was not read';
    return `${rate}${where} are documents the data stream rejected and kept in its failure store${why}`;
  }
  const what = [reason, outcome, statusCode === undefined ? undefined : `HTTP ${statusCode}`]
    .filter(Boolean)
    .join(', ');
  return `${rate}${where}${what ? ` with ${what}` : ''}`;
};

const summarizeDestination = (
  destination: UnitConfiguration['destinations'][number],
  { events, latency, error }: StreamsUnit.StatsDestinationResult,
  collections: DestinationCollection[] | undefined,
  causes: FailureCauseSummary[]
): DestinationStatsSummary => {
  const { failed, incoming } = events;
  // A destination that reported nothing gets one "no data" and not one per number.
  const isSilent = [incoming.rate, incoming.total, failed.rate, latency.average].every(
    ({ value }) => value === null
  );
  return {
    id: destination.id,
    ...(destination.name ? { name: destination.name } : {}),
    type: destination.type,
    received: formatRate(incoming.rate),
    ...(isSilent
      ? {}
      : {
          received_total: formatValue(incoming.total),
          failed: formatRate(failed.rate),
          failed_share: formatPercentage(failed.percentage),
          authentication_failures: formatRate(failed.authentication.rate),
          authorization_failures: formatRate(failed.authorization.rate),
          ...(causes.length > 0 ? { top_failure_causes: causes } : {}),
          average_latency: formatValue(latency.average),
        }),
    ...(collections
      ? {
          written_to: [...collections]
            .sort((left, right) => right.documents - left.documents)
            .slice(0, MAX_COLLECTIONS),
        }
      : {}),
    ...(error ? { error: error.reason } : {}),
  };
};

const findLiveness = (liveness: Liveness | undefined): UnitStatsFinding[] => {
  if (liveness?.state === 'down') {
    return [
      {
        code: 'unit_down',
        severity: 'problem',
        message: liveness.last_seen
          ? `The unit is down: its last heartbeat was at ${liveness.last_seen}, so nothing is processed now.`
          : 'The unit is down: it was published and never sent a heartbeat, so nothing is processed.',
        components: [],
      },
    ];
  }
  if (liveness?.state === 'no_heartbeat') {
    return [
      {
        code: 'no_heartbeat',
        severity: 'note',
        message:
          'The unit sent no heartbeat lately. It may be new and still coming up, may have been silent for a long time, or was never published.',
        components: [],
      },
    ];
  }
  return [];
};

const findSourceIssues = (
  unit: UnitConfiguration,
  stats: StreamsUnit.StatsResponse['components']
): UnitStatsFinding[] =>
  unit.sources.flatMap((source): UnitStatsFinding[] => {
    const result = stats.sources[source.id];
    if (!result || result.error) {
      return [];
    }
    const ref: UnitStatsComponentRef = { kind: 'source', id: source.id };
    const findings: UnitStatsFinding[] = [];
    const failed = result.requests?.failed;
    if (failed && isPositive(failed.rate)) {
      const classes = [
        isPositive(failed.authentication.rate)
          ? [`authentication (401) ${formatRate(failed.authentication.rate)}`]
          : [],
        isPositive(failed.authorization.rate)
          ? [`authorization (403) ${formatRate(failed.authorization.rate)}`]
          : [],
        isPositive(failed.throttled.rate)
          ? [`throttled (429) ${formatRate(failed.throttled.rate)}`]
          : [],
      ].flat();
      findings.push({
        code: 'source_requests_failing',
        severity: 'problem',
        message: `Source ${labelOf(source)} fails ${formatRate(failed.rate)} of its requests (${formatPercentage(
          failed.percentage
        )})${classes.length > 0 ? `: ${classes.join(', ')}` : ''}. Whoever sends to it gets errors.`,
        components: [ref],
      });
    }

    const { rate: accepted } = result.events.accepted;
    if (!isPositive(accepted)) {
      findings.push({
        code: 'source_receives_nothing',
        severity: 'note',
        message:
          accepted.value === null
            ? `Source ${labelOf(source)} reported nothing in the window: nothing was sent to it, or it is not running. Nothing can reach what it feeds.`
            : `Source ${labelOf(source)} accepted none of what was sent to it in the window, so nothing can reach what it feeds.`,
        components: [ref],
      });
      return findings;
    }

    const destinationsById = new Map(unit.destinations.map((item) => [item.id, item]));
    for (const destinationId of reachableDestinationIds(unit, source.id)) {
      const destination = destinationsById.get(destinationId);
      const destinationResult = stats.destinations[destinationId];
      if (!destination || !destinationResult || destinationResult.error) {
        continue;
      }
      if (!isPositive(destinationResult.events.incoming.rate)) {
        findings.push({
          code: 'nothing_reaches_destination',
          // Not a problem by itself: a condition that matches nothing right now looks the same.
          severity: 'note',
          message: `Source ${labelOf(source)} accepts ${formatRate(
            accepted
          )} and destination ${labelOf(
            destination
          )}, which it feeds, received nothing in the window. Either no record passes the filters and routing conditions on the way to it, or the records fail before they arrive.`,
          components: [ref, { kind: 'destination', id: destinationId }],
        });
      }
    }
    return findings;
  });

const findProcessorIssues = (
  unit: UnitConfiguration,
  stats: StreamsUnit.StatsResponse['components']
): UnitStatsFinding[] =>
  (unit.processors ?? []).flatMap((processor): UnitStatsFinding[] => {
    const failing = (stats.processors[processor.id]?.instances ?? []).filter(({ events }) =>
      isPositive(events.failed.rate)
    );
    if (failing.length === 0) {
      return [];
    }
    const places = failing.map(
      ({ pipeline_id: pipelineId, route_index: routeIndex, events }) =>
        `${formatRate(events.failed.rate)} in pipeline "${pipelineId}"${
          routeIndex === null ? '' : ` (rule ${routeIndex})`
        }`
    );
    return [
      {
        code: 'processor_failing',
        severity: 'problem',
        message: `Processor "${processor.id}" (${processor.type}) fails records: ${places.join(', ')}.`,
        components: [{ kind: 'processor', id: processor.id }],
      },
    ];
  });

const findDestinationIssues = (
  unit: UnitConfiguration,
  stats: StreamsUnit.StatsResponse['components'],
  causesOf: (id: string) => FailureCauseSummary[]
): UnitStatsFinding[] =>
  unit.destinations.flatMap((destination): UnitStatsFinding[] => {
    const result = stats.destinations[destination.id];
    if (!result || result.error) {
      return [];
    }
    const { failed } = result.events;
    const ref: UnitStatsComponentRef = { kind: 'destination', id: destination.id };
    if (isPositive(failed.authentication.rate) || isPositive(failed.authorization.rate)) {
      return [
        {
          code: 'destination_refuses_credentials',
          severity: 'problem',
          message: `Destination ${labelOf(
            destination
          )} is refused by where it writes to: authentication (401) ${formatRate(
            failed.authentication.rate
          )}, authorization (403) ${formatRate(
            failed.authorization.rate
          )}. Its API key is wrong, expired or lacks a privilege.`,
          components: [ref],
        },
      ];
    }
    if (isPositive(failed.rate)) {
      const causes = causesOf(destination.id).map(describeCause);
      return [
        {
          code: 'destination_failing',
          severity: 'problem',
          message: `Destination ${labelOf(destination)} fails ${formatRate(
            failed.rate
          )} (${formatPercentage(failed.percentage)} of what it receives)${
            causes.length > 0 ? `: ${causes.join('. ')}` : ''
          }.`,
          components: [ref],
        },
      ];
    }
    return [];
  });

const findUnknownFailures = (
  unit: UnitConfiguration,
  { sources, processors, destinations }: StreamsUnit.StatsResponse['components']
): UnitStatsComponentRef[] => [
  ...unit.sources.flatMap(({ id }): UnitStatsComponentRef[] => {
    const result = sources[id];
    const isUnknown =
      result && (result.error || (result.requests?.failed.rate.value ?? null) === null);
    return isUnknown ? [{ kind: 'source', id }] : [];
  }),
  ...(unit.processors ?? []).flatMap(({ id }): UnitStatsComponentRef[] => {
    const result = processors[id];
    const isUnknown =
      result &&
      (result.error ||
        result.instances.length === 0 ||
        result.instances.some(({ events }) => events.failed.rate.value === null));
    return isUnknown ? [{ kind: 'processor', id }] : [];
  }),
  ...unit.destinations.flatMap(({ id }): UnitStatsComponentRef[] => {
    const result = destinations[id];
    const isUnknown = result && (result.error || result.events.failed.rate.value === null);
    return isUnknown ? [{ kind: 'destination', id }] : [];
  }),
];

/** Turns the stats of a unit into short records per component and the findings the numbers show. */
export const summarizeUnitStats = ({
  unit,
  stats,
  collections,
  failureCauses,
  failureStoreErrors,
  liveness,
}: {
  unit: UnitConfiguration;
  stats: StreamsUnit.StatsResponse;
  collections?: Record<string, DestinationCollection[]>;
  /** What the exporters reported of the failed items, by destination id. */
  failureCauses?: Record<string, DestinationFailureCause[]>;
  /** The errors of failure stores of this cluster, by data stream. */
  failureStoreErrors?: FailureStoreErrorsByDataStream;
  liveness?: Liveness;
}): UnitStatsSummary => {
  const { components } = stats;
  const localDestinationIds = new Set(
    unit.destinations.filter(writesToThisCluster).map(({ id }) => id)
  );
  const causesOf = (id: string): FailureCauseSummary[] => {
    const result = components.destinations[id];
    return result
      ? topFailureCauses(
          result.events,
          failureCauses?.[id],
          // The failure stores read are of this cluster, so they say nothing of a remote one.
          localDestinationIds.has(id) ? failureStoreErrors : undefined
        )
      : [];
  };
  return {
    findings: [
      ...findLiveness(liveness),
      ...findSourceIssues(unit, components),
      ...findProcessorIssues(unit, components),
      ...findDestinationIssues(unit, components, causesOf),
    ],
    no_failure_numbers: findUnknownFailures(unit, components),
    sources: unit.sources.flatMap((source) => {
      const result = components.sources[source.id];
      return result ? [summarizeSource(source, result)] : [];
    }),
    processors: (unit.processors ?? []).flatMap((processor) => {
      const result = components.processors[processor.id];
      return result ? [summarizeProcessor(processor, result)] : [];
    }),
    destinations: unit.destinations.flatMap((destination) => {
      const result = components.destinations[destination.id];
      return result
        ? [
            summarizeDestination(
              destination,
              result,
              collections?.[destination.id],
              causesOf(destination.id)
            ),
          ]
        : [];
    }),
  };
};

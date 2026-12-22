/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import {
  decodeJourneyStep,
  DEFAULT_JOURNEY_DIRECTION,
  JOURNEY_ENTRY_NODE_ID,
  JOURNEY_EVIDENCE_SESSIONS,
  JOURNEY_EXIT_NODE_ID,
  JOURNEY_FILTER_NAMES,
  JOURNEY_PATH_LENGTH,
  JOURNEY_PATH_MIN_SESSIONS,
  JOURNEY_PROBLEM_PATHS,
  JOURNEY_SIGNAL_MIN_SESSIONS,
  JOURNEY_WATCH_SESSIONS,
  type ApplicationJourneyResponse,
  type ApplicationJourneySignalsResponse,
  type JourneyMoveSignals,
  type JourneyNodeSignals,
  type JourneyProblemPath,
  type JourneySignalKind,
  type JourneySignalShares,
  type ApplicationJourneyStepResponse,
  type ApplicationJourneyStepsResponse,
  type JourneyNodeRef,
  type JourneyComparison,
  type JourneyComparisonData,
  type JourneySessionSteps,
  journeyComparisonRange,
  type JourneyStep,
  type JourneyStepDetails,
  type JourneyStepOption,
} from '../../../common/journeys';
import { runEsql, timeFilter } from '../../lib/esql';
import { sortEnvironments } from '../../lib/helpers/environment';
import { pickerEnvironments } from '../../lib/otel/environments';
import { toTabFilterOptions } from '../../lib/otel/tab_filters';
import type { ApplicationSearch } from '../application_tab_route';
import {
  compareJourney,
  journeyResponseOf,
  modelJourney,
  nodeVisits,
  pathGroups,
  linkMovesOf,
  percentileOf,
  visitOf,
  type BuildJourneyOptions,
  type JourneyModel,
} from './build_journey';
import {
  journeyQuery,
  journeySessionsQuery,
  journeyStepsQuery,
  stepDetailsQuery,
  type JourneySessionsParams,
  type JourneySessionsRow,
  type JourneySessionRow,
  type JourneyStepRow,
  type StepDetailsRow,
} from './journey_queries';
import { journeyPickerSearch } from './picker_search';
import { estimateOf, PROBE_SLICE, sliceFor, type SessionSlice } from './session_slices';
import {
  evidenceSessionsOf,
  sessionsToWatch,
  stepEvidenceQuery,
  toStepEvidence,
  type StepEvidenceRow,
} from './step_evidence';

export const JOURNEY_SPAN_NAME = 'get_journey';
export const JOURNEY_COMPARISON_SPAN_NAME = 'get_journey_comparison';
export const JOURNEY_STEPS_SPAN_NAME = 'get_journey_steps';
export const JOURNEY_PICKERS_SPAN_NAME = 'get_journey_pickers';
export const JOURNEY_STEP_SPAN_NAME = 'get_journey_step';
export const JOURNEY_STEP_EVIDENCE_SPAN_NAME = 'get_journey_step_evidence';
export const JOURNEY_STEP_DETAILS_SPAN_NAME = 'get_journey_step_details';
export const JOURNEY_SIGNALS_SPAN_NAME = 'get_journey_signals';
export const JOURNEY_SIGNALS_EVIDENCE_SPAN_NAME = 'get_journey_signals_evidence';
/** Added to a read's span name for its count of the sessions of `PROBE_SLICE`. */
export const SESSIONS_PROBE_SPAN_SUFFIX = '_sessions_probe';

/** The period's documents in the environment, and those the KQL query matches when given. */
const filterOf = ({
  start,
  end,
  environment,
  kuery,
}: Pick<
  ApplicationSearch,
  'start' | 'end' | 'environment' | 'kuery'
>): estypes.QueryDslQueryContainer => {
  const period = timeFilter(start, end, environment);
  return kuery ? { bool: { filter: [period, kuery] } } : period;
};

/** What the journey routes read their sessions with: the journey's settings and its sessions' length. */
type JourneyReadOptions = Pick<BuildJourneyOptions, 'direction' | 'anchor' | 'includeClicks'> & {
  sessionSteps?: JourneySessionSteps;
};

/**
 * The slice of the sessions of `params` a read takes: about `JOURNEY_SLICE_SESSIONS` of them
 * (`sliceFor`), judged from those of `PROBE_SLICE`, or all of them when there are no more.
 */
const readSessionSlice = async (
  search: ApplicationSearch,
  params: Omit<JourneySessionsParams, 'sessionsBelow'>,
  operationName: string
): Promise<SessionSlice | undefined> => {
  const [probe] = await runEsql<JourneySessionsRow>(
    search.esClient,
    `${operationName}${SESSIONS_PROBE_SPAN_SUFFIX}`,
    journeySessionsQuery({ ...params, sessionsBelow: PROBE_SLICE.below }),
    filterOf(search)
  );
  return sliceFor(probe?.sessions ?? 0);
};

/** A read of a journey's sessions, and the slice of them it took: unset when it read them all. */
interface JourneyRead {
  rows: JourneySessionRow[];
  slice?: SessionSlice;
}

/**
 * The sessions' steps from the anchor, or back from it, one row per session of the sample. With
 * more sessions than the sample needs, it reads a slice of them by their ids (`readSessionSlice`)
 * rather than every session's events, so its cost follows the sample, not the time range.
 */
const readJourney = async (
  search: ApplicationSearch,
  { direction, anchor, includeClicks, sessionSteps }: JourneyReadOptions,
  operationName: string
): Promise<JourneyRead> => {
  const { esClient, serviceName, filters, indices } = search;
  const params = { serviceName, filters, indices, direction, anchor, includeClicks, sessionSteps };
  const slice = await readSessionSlice(search, params, operationName);
  const rows = await runEsql<JourneySessionRow>(
    esClient,
    operationName,
    journeyQuery({ ...params, sessionsBelow: slice?.below }),
    filterOf(search)
  );
  return { rows, slice };
};

/** A count of the sessions of `slice`, as many as there are of all of them. */
const estimateFor = (count: number, slice: SessionSlice | undefined): number =>
  slice ? estimateOf(count, slice.share) : count;

/** The share of the sessions a read took, when it took a slice of them. */
const sessionShareOf = (slice: SessionSlice | undefined): { sessionShare?: number } =>
  slice ? { sessionShare: slice.share } : {};

/**
 * Where each click and action step of `ids` happened, and on what, by its encoded step: the most
 * frequent element tag, `data-otel-action` name and page of its events, in the slice of the sessions
 * the steps were read from (`sessionsBelow`), when they were.
 */
const readStepDetails = async (
  search: ApplicationSearch,
  ids: Iterable<string>,
  sessionsBelow?: string
): Promise<Map<string, JourneyStepDetails>> => {
  const steps = [...new Set(ids)]
    .map(decodeJourneyStep)
    .filter((step): step is JourneyStep => step !== undefined && step.type !== 'page');
  if (steps.length === 0) {
    return new Map();
  }
  const { esClient, serviceName, indices } = search;
  const rows = await runEsql<StepDetailsRow>(
    esClient,
    JOURNEY_STEP_DETAILS_SPAN_NAME,
    stepDetailsQuery({ serviceName, indices, steps, sessionsBelow }),
    filterOf(search)
  );
  const details = new Map<string, JourneyStepDetails>();
  // The rows come with the most events first, so a step's first row is its most frequent.
  for (const { step, tag, name, page } of rows) {
    if (!details.has(step)) {
      details.set(step, {
        ...(tag ? { tagName: tag } : {}),
        ...(name ? { name } : {}),
        ...(page ? { page } : {}),
      });
    }
  }
  return details;
};

/** Where an application's sessions went from the anchor, or came from to it. */
export const getJourney = async ({
  direction,
  anchor,
  steps,
  combineRepeated,
  includeClicks,
  through,
  sessionSteps,
  compareTo,
  ...search
}: ApplicationSearch &
  BuildJourneyOptions &
  Pick<JourneyReadOptions, 'sessionSteps'> & {
    compareTo?: JourneyComparison;
  }): Promise<ApplicationJourneyResponse> => {
  const readOptions = { direction, anchor, includeClicks, sessionSteps };
  const options = { direction, anchor, steps, combineRepeated, includeClicks, through };
  const compareRange = compareTo && journeyComparisonRange(compareTo, search);
  // The journey compared with is read with it, so the chart waits for the slower of the two.
  const [read, compareRead] = await Promise.all([
    readJourney(search, readOptions, JOURNEY_SPAN_NAME),
    compareRange
      ? readJourney({ ...search, ...compareRange }, readOptions, JOURNEY_COMPARISON_SPAN_NAME)
      : undefined,
  ]);
  const model = modelJourney(read.rows, options);
  const journey = journeyResponseOf(model);
  const compared = compareRead && modelJourney(compareRead.rows, options);
  const comparison: JourneyComparisonData | undefined =
    compareTo && compareRange && compareRead && compared
      ? {
          comparison: compareTo,
          start: new Date(compareRange.start).toISOString(),
          end: new Date(compareRange.end).toISOString(),
          sessions: compared.paths.length,
          matchingSessions: estimateFor(compared.matchingSessions, compareRead.slice),
          ...sessionShareOf(compareRead.slice),
          ...compareJourney(model, compared),
        }
      : undefined;
  const details = await readStepDetails(
    search,
    journey.columns.flatMap(({ nodes }) => nodes.map(({ id }) => id)),
    read.slice?.below
  );
  return {
    ...journey,
    matchingSessions: estimateFor(journey.matchingSessions, read.slice),
    ...sessionShareOf(read.slice),
    columns: journey.columns.map((column) => ({
      ...column,
      nodes: column.nodes.map((node) => {
        const nodeDetails = details.get(node.id);
        return nodeDetails ? { ...node, details: nodeDetails } : node;
      }),
    })),
    ...(comparison && { comparison }),
  };
};

/**
 * What the sessions of one node of a journey ran into while on its step, and which of them to
 * watch, those with errors or frustration first. For the node of the sessions that ended, what
 * they ran into on their last step next to what those that went on ran into on the same column.
 */
export const getJourneyStep = async ({
  direction,
  anchor,
  steps,
  combineRepeated,
  includeClicks,
  through,
  node,
  sessionSteps,
  ...search
}: ApplicationSearch &
  BuildJourneyOptions &
  Pick<JourneyReadOptions, 'sessionSteps'> & {
    node: JourneyNodeRef;
  }): Promise<ApplicationJourneyStepResponse> => {
  const { esClient, serviceName, indices } = search;
  const { rows } = await readJourney(
    search,
    { direction, anchor, includeClicks, sessionSteps },
    JOURNEY_STEP_SPAN_NAME
  );
  const model = modelJourney(rows, {
    direction,
    anchor,
    steps,
    combineRepeated,
    includeClicks,
    through,
  });
  const { sessions, visits, continued } = nodeVisits(model, node);
  const evidenceSessions = [
    ...new Set([...evidenceSessionsOf(visits), ...evidenceSessionsOf(continued ?? [])]),
  ];
  const evidenceRows =
    evidenceSessions.length > 0
      ? await runEsql<StepEvidenceRow>(
          esClient,
          JOURNEY_STEP_EVIDENCE_SPAN_NAME,
          stepEvidenceQuery({ serviceName, indices, sessionIds: evidenceSessions }),
          filterOf(search)
        )
      : [];
  const own = toStepEvidence(visits, evidenceRows);
  const nodeSessions = [...new Set(visits.map(({ session }) => session))];
  const isTroubled = (session: string) => own.troubledSessions.has(session);
  return {
    sessions,
    evidence: own.evidence,
    ...(continued && { continued: toStepEvidence(continued, evidenceRows).evidence }),
    sessionIds: [
      ...nodeSessions.filter(isTroubled),
      ...nodeSessions.filter((session) => !isTroubled(session)),
    ].slice(0, JOURNEY_WATCH_SESSIONS),
    jsErrorSessionIds: sessionsToWatch(own.errorSessions),
    failedRequestSessionIds: sessionsToWatch(own.failedRequestSessions),
    frustratedSessionIds: sessionsToWatch(own.frustratedSessions),
  };
};

/**
 * The steps of an application's sessions that the most went through, for the anchor picker, and
 * its environments and filter values, for the tab's other pickers.
 */
export const getJourneySteps = async (
  search: ApplicationSearch
): Promise<ApplicationJourneyStepsResponse> => {
  const { esClient, serviceName, filters, indices } = search;
  // Like a journey, the steps of a slice of the sessions when there are more than it needs.
  const readSteps = async () => {
    const slice = await readSessionSlice(
      search,
      { serviceName, filters, indices, direction: DEFAULT_JOURNEY_DIRECTION, includeClicks: true },
      JOURNEY_STEPS_SPAN_NAME
    );
    const rows = await runEsql<JourneyStepRow>(
      esClient,
      JOURNEY_STEPS_SPAN_NAME,
      journeyStepsQuery({ serviceName, filters, indices, sessionsBelow: slice?.below }),
      filterOf(search)
    );
    return { rows, slice };
  };
  const [{ rows, slice }, { aggregations }] = await Promise.all([
    readSteps(),
    esClient.search(JOURNEY_PICKERS_SPAN_NAME, journeyPickerSearch(search)),
  ]);
  const details = await readStepDetails(
    search,
    rows.map(({ step }) => step),
    slice?.below
  );
  return {
    serviceName,
    environments: sortEnvironments(pickerEnvironments(aggregations)),
    filterOptions: toTabFilterOptions(JOURNEY_FILTER_NAMES, aggregations?.filterOptions),
    steps: rows.flatMap(({ step, sessions }): JourneyStepOption[] => {
      const decoded = decodeJourneyStep(step);
      const stepDetails = details.get(step);
      return decoded
        ? [
            {
              step: decoded,
              sessions: estimateFor(sessions, slice),
              ...(stepDetails && { details: stepDetails }),
            },
          ]
        : [];
    }),
    ...sessionShareOf(slice),
  };
};

const NO_SIGNALS: JourneySignalShares = {
  jsErrors: 0,
  failedRequests: 0,
  frustration: 0,
  poorLcp: 0,
};

/**
 * The ways sessions went from the anchor that the most of them ran into trouble on: the share of
 * the sessions read that hit a JS error or frustration on the way's steps, times those that went
 * that way.
 */
const problemPathsOf = (
  model: JourneyModel,
  sample: ReadonlySet<string>,
  evidenceRows: readonly StepEvidenceRow[]
): JourneyProblemPath[] =>
  pathGroups(model, JOURNEY_PATH_LENGTH)
    .flatMap(({ nodes, paths }): JourneyProblemPath[] => {
      const offsets = new Set(nodes.map(({ offset }) => offset));
      const sampled = paths.filter(({ session }) => sample.has(session));
      if (sampled.length < JOURNEY_PATH_MIN_SESSIONS) {
        return [];
      }
      const { evidence, troubledSessions } = toStepEvidence(
        sampled.flatMap(({ session, steps }) =>
          steps.filter(({ offset }) => offsets.has(offset)).map((step) => visitOf(session, step))
        ),
        evidenceRows
      );
      // A capped evidence read can leave too few of them.
      if (evidence.sessions < JOURNEY_PATH_MIN_SESSIONS) {
        return [];
      }
      const troubled = Math.round((paths.length * troubledSessions.size) / evidence.sessions);
      const durations = paths.flatMap(({ steps }) => {
        const own = steps.filter(({ offset }) => offsets.has(offset));
        return own.length > 1 ? [own[own.length - 1].at - own[0].at] : [];
      });
      return troubled > 0
        ? [
            {
              nodes,
              sessions: paths.length,
              sampledSessions: evidence.sessions,
              jsErrors: evidence.jsErrorSessions / evidence.sessions,
              frustration: evidence.frustratedSessions / evidence.sessions,
              troubledSessions: troubled,
              p75Ms: percentileOf(durations, 0.75),
            },
          ]
        : [];
    })
    .sort((a, b) => b.troubledSessions - a.troubledSessions || b.sessions - a.sessions)
    .slice(0, JOURNEY_PROBLEM_PATHS);

/**
 * How long each move of the chart took, and the shares of its sessions read that hit a JS error or
 * frustration on the step they left, or for a move from an entry on the step they started on.
 */
export const journeyMoveSignals = (
  model: JourneyModel,
  sample: ReadonlySet<string>,
  evidenceRows: readonly StepEvidenceRow[]
): JourneyMoveSignals[] => {
  const first = model.columns[0]?.offset ?? 0;
  return linkMovesOf(model).map(({ sourceColumn, source, target, moves }) => {
    const durations = moves.flatMap(({ from, to }) => (from && to ? [to.at - from.at] : []));
    const visits = moves.flatMap(({ session, from, to }) => {
      const step = from ?? to;
      return step && sample.has(session) ? [visitOf(session, step)] : [];
    });
    const { evidence } = toStepEvidence(visits, evidenceRows);
    const isRead = evidence.sessions >= JOURNEY_SIGNAL_MIN_SESSIONS;
    const isTimed = durations.length >= JOURNEY_SIGNAL_MIN_SESSIONS;
    return {
      source: { offset: first + sourceColumn, id: source },
      target: { offset: first + sourceColumn + 1, id: target },
      medianMs: isTimed ? percentileOf(durations, 0.5) : null,
      p75Ms: isTimed ? percentileOf(durations, 0.75) : null,
      jsErrors: isRead ? evidence.jsErrorSessions / evidence.sessions : null,
      frustration: isRead ? evidence.frustratedSessions / evidence.sessions : null,
    };
  });
};

/**
 * What the sessions of each node of a journey ran into on its step, as shares, and the shares of
 * every step of the journey, from a sample of its sessions: the first of the journey's own sample,
 * so the same data gives the same badges.
 */
export const getJourneySignals = async ({
  direction,
  anchor,
  steps,
  combineRepeated,
  includeClicks,
  through,
  sessionSteps,
  ...search
}: ApplicationSearch &
  BuildJourneyOptions &
  Pick<JourneyReadOptions, 'sessionSteps'>): Promise<ApplicationJourneySignalsResponse> => {
  const { esClient, serviceName, indices } = search;
  const { rows, slice } = await readJourney(
    search,
    { direction, anchor, includeClicks, sessionSteps },
    JOURNEY_SIGNALS_SPAN_NAME
  );
  const model = modelJourney(rows, {
    direction,
    anchor,
    steps,
    combineRepeated,
    includeClicks,
    through,
  });
  const sample = new Set(
    model.paths.slice(0, JOURNEY_EVIDENCE_SESSIONS).map(({ session }) => session)
  );
  if (sample.size === 0) {
    return {
      sessions: 0,
      baseline: NO_SIGNALS,
      nodes: [],
      problemPaths: [],
      moves: [],
      steps: {},
    };
  }
  const evidenceRows = await runEsql<StepEvidenceRow>(
    esClient,
    JOURNEY_SIGNALS_EVIDENCE_SPAN_NAME,
    stepEvidenceQuery({ serviceName, indices, sessionIds: [...sample] }),
    filterOf(search)
  );

  const nodes: JourneyNodeSignals[] = model.columns.flatMap(({ offset, nodes: columnNodes }) =>
    columnNodes.flatMap(({ id }) => {
      const visits = nodeVisits(model, { offset, id }).visits.filter(({ session }) =>
        sample.has(session)
      );
      if (visits.length === 0) {
        return [];
      }
      const { evidence } = toStepEvidence(visits, evidenceRows);
      if (evidence.sessions === 0) {
        return [];
      }
      const shareOf = (count: number, of: number) => (of > 0 ? count / of : 0);
      return [
        {
          offset,
          id,
          sessions: evidence.sessions,
          lcpSessions: evidence.lcpSessions,
          jsErrors: shareOf(evidence.jsErrorSessions, evidence.sessions),
          failedRequests: shareOf(evidence.failedRequestSessions, evidence.sessions),
          frustration: shareOf(evidence.frustratedSessions, evidence.sessions),
          poorLcp: shareOf(evidence.poorLcpSessions, evidence.lcpSessions),
        },
      ];
    })
  );

  // The journey's shares are its steps', each weighed by its sessions; a boundary repeats a step.
  const stepNodes = nodes.filter(
    ({ id }) => id !== JOURNEY_EXIT_NODE_ID && id !== JOURNEY_ENTRY_NODE_ID
  );
  // Each share is weighed by the sessions it is of: the LCP's by those that measured one.
  const weightOf = (node: JourneyNodeSignals, kind: JourneySignalKind) =>
    kind === 'poorLcp' ? node.lcpSessions : node.sessions;
  const weighted = (kind: JourneySignalKind) => {
    const total = stepNodes.reduce((sum, node) => sum + weightOf(node, kind), 0);
    return total > 0
      ? stepNodes.reduce((sum, node) => sum + node[kind] * weightOf(node, kind), 0) / total
      : 0;
  };
  const baseline: JourneySignalShares = {
    jsErrors: weighted('jsErrors'),
    failedRequests: weighted('failedRequests'),
    frustration: weighted('frustration'),
    poorLcp: weighted('poorLcp'),
  };

  const problemPaths = problemPathsOf(model, sample, evidenceRows);
  const details = await readStepDetails(
    search,
    problemPaths.flatMap(({ nodes: pathNodes }) => pathNodes.map(({ id }) => id)),
    slice?.below
  );

  return {
    sessions: sample.size,
    baseline,
    nodes,
    problemPaths,
    moves: journeyMoveSignals(model, sample, evidenceRows),
    steps: Object.fromEntries(details),
  };
};

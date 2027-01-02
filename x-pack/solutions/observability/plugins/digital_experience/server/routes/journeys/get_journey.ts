/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import {
  DEFAULT_JOURNEY_DIRECTION,
  isClickNameSource,
  JOURNEY_ENTRY_NODE_ID,
  JOURNEY_EVIDENCE_SESSIONS,
  JOURNEY_EXIT_NODE_ID,
  JOURNEY_FILTER_NAMES,
  JOURNEY_MAX_SESSIONS,
  JOURNEY_PATH_LENGTH,
  JOURNEY_PATH_MIN_SESSIONS,
  JOURNEY_PROBLEM_PATHS,
  JOURNEY_SIGNAL_MIN_SESSIONS,
  JOURNEY_SLICE_SESSIONS,
  JOURNEY_WATCH_SESSIONS,
  type ApplicationJourneyResponse,
  type ApplicationJourneySignalsResponse,
  type ApplicationStepSuggestionsResponse,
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
  type JourneyStepDetails,
  type JourneyStepOption,
} from '../../../common/journeys';
import { decodeJourneyStep, type JourneyStep } from '../../../common/analysis/step';
import { runEsql, timeFilter } from '../../lib/esql';
import { retainedSummaries, summariesCoverPeriod } from '../../services/sessions/summaries_cover';
import type { SummariesReach } from '../../services/sessions/summaries_reach';
import { canReadSummaries, summariesScopeQuery } from '../overview/otel/summary_filters';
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
  journeyPickQuery,
  journeyQuery,
  journeySessionsQuery,
  journeyStepsQuery,
  routelessPageViewsQuery,
  stepDetailsQuery,
  type JourneyPickRow,
  type JourneySessionsParams,
  type JourneySessionsRow,
  type SessionScope,
  type JourneySessionRow,
  type JourneyStepRow,
  type StepDetailsRow,
} from './journey_queries';
import { journeyPickerSearch } from './picker_search';
import {
  estimateOf,
  PROBE_SLICE,
  sliceFor,
  type SessionSlice,
} from '../../../common/analysis/sampling';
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
export const JOURNEY_STEP_SUGGESTIONS_SPAN_NAME = 'get_step_suggestions';
export const JOURNEY_PICKERS_SPAN_NAME = 'get_journey_pickers';
export const JOURNEY_STEP_SPAN_NAME = 'get_journey_step';
export const JOURNEY_STEP_EVIDENCE_SPAN_NAME = 'get_journey_step_evidence';
export const JOURNEY_STEP_DETAILS_SPAN_NAME = 'get_journey_step_details';
export const JOURNEY_SIGNALS_SPAN_NAME = 'get_journey_signals';
export const JOURNEY_SIGNALS_EVIDENCE_SPAN_NAME = 'get_journey_signals_evidence';
/** Added to a read's span name for its count of the sessions of `PROBE_SLICE`. */
export const SESSIONS_PROBE_SPAN_SUFFIX = '_sessions_probe';
/** Added to a read's span name for its pick of the sessions from the events (`journeyPickQuery`). */
export const PICK_SPAN_SUFFIX = '_pick';
/** Added to a read's span name for its look for a page view without a route. */
export const ROUTELESS_SPAN_SUFFIX = '_routeless';
/** Added to a read's span name for its pick of the sessions from the summaries. */
export const SUMMARIES_PICK_SPAN_SUFFIX = '_summaries_pick';

/** The session summaries' fields a journey picks its sessions by. */
const SUMMARY_SESSION_ID_FIELD = 'session.id';
const SUMMARY_JOURNEY_ROUTES_FIELD = 'journey_routes';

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
  return sliceFor(probe?.sessions ?? 0, JOURNEY_SLICE_SESSIONS);
};

/**
 * The most characters of session ids a read lists: ES|QL refuses a statement of more than a million.
 * EDOT Browser's ids are UUIDs, so a full sample of `JOURNEY_MAX_SESSIONS` takes about 400,000.
 */
const SESSION_IDS_MAX_CHARS = 600_000;

/** The first of `ids` that fit in `SESSION_IDS_MAX_CHARS`, quoted and separated as listed. */
const withinQueryLength = (ids: readonly string[]): string[] => {
  let chars = 0;
  const fitting: string[] = [];
  for (const id of ids) {
    chars += id.length + 4;
    if (chars > SESSION_IDS_MAX_CHARS) {
      break;
    }
    fitting.push(id);
  }
  return fitting;
};

const valuesOf = (value: string | string[] | null | undefined): string[] => {
  if (value === null || value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
};

/**
 * Which sessions a read takes. `counted`: the journey's every session counted and a sample of them
 * picked from the events (`journeyPickQuery`). `candidates`: a sample of the sessions whose summary
 * went through the anchor's page, of which the read keeps those that reached it in the range.
 * `slice`: a slice of the sessions by their ids, or all of them.
 */
type SessionPick =
  | { kind: 'counted'; ids: string[]; sessions: number }
  | { kind: 'candidates'; ids: string[]; candidates: number }
  | { kind: 'slice'; slice?: SessionSlice };

/** Whether the read bounds its sessions' length. */
const boundsLength = ({ min, max }: JourneySessionSteps = {}): boolean =>
  min !== undefined || max !== undefined;

/**
 * A sample of the sessions whose summary has the anchor's page, from the session summaries, when
 * they can stand for the events: the anchor is a page, the summaries cover the range
 * (`summariesCoverPeriod`), and nothing they don't keep narrows the sessions (`canReadSummaries`,
 * the sessions' length). `undefined` otherwise, when the summaries can't be read (as without `read`
 * on their index), or when none has the page, which may only be an index without `journey_routes`.
 */
const pickFromSummaries = async (
  search: ApplicationSearch,
  { anchor, sessionSteps }: JourneyReadOptions,
  summaries: SummariesReach | null | undefined,
  operationName: string
): Promise<SessionPick | undefined> => {
  const { esClient, serviceName, environment, filters = {}, kuery, start, end, indices } = search;
  if (
    anchor?.type !== 'page' ||
    boundsLength(sessionSteps) ||
    !canReadSummaries(filters, kuery) ||
    !summariesCoverPeriod(start, end, retainedSummaries(summaries ?? null))
  ) {
    return undefined;
  }
  try {
    const { hits } = await esClient.search(`${operationName}${SUMMARIES_PICK_SPAN_SUFFIX}`, {
      index: indices.browserSessions,
      size: JOURNEY_MAX_SESSIONS,
      track_total_hits: true,
      _source: false,
      docvalue_fields: [SUMMARY_SESSION_ID_FIELD],
      sort: [{ [SUMMARY_SESSION_ID_FIELD]: 'asc' as const }],
      query: {
        bool: {
          filter: [
            summariesScopeQuery({ serviceName, environment, filters, start, end }),
            { term: { [SUMMARY_JOURNEY_ROUTES_FIELD]: anchor.key } },
          ],
        },
      },
    });
    const candidates = typeof hits.total === 'number' ? hits.total : (hits.total?.value ?? 0);
    const ids = withinQueryLength(
      hits.hits.flatMap(({ fields }) =>
        (fields?.[SUMMARY_SESSION_ID_FIELD] ?? []).filter(
          (id: unknown): id is string => typeof id === 'string'
        )
      )
    );
    return candidates > 0 && ids.length > 0 ? { kind: 'candidates', ids, candidates } : undefined;
  } catch {
    // The events answer instead: the summaries only make the read cheaper.
    return undefined;
  }
};

/**
 * Which sessions a read takes (`SessionPick`). The events give an exact count and a sample from
 * the fields they hold as they are, which works for every anchor but a page of an application
 * that names some pages by their URL's path; such a page is picked from the summaries, or else read
 * from a slice of the sessions.
 */
const pickSessions = async (
  search: ApplicationSearch,
  params: Omit<JourneySessionsParams, keyof SessionScope>,
  summaries: SummariesReach | null | undefined,
  operationName: string
): Promise<SessionPick> => {
  const { esClient } = search;
  const [[counted], routeless] = await Promise.all([
    runEsql<JourneyPickRow>(
      esClient,
      `${operationName}${PICK_SPAN_SUFFIX}`,
      journeyPickQuery(params),
      filterOf(search)
    ),
    params.anchor?.type === 'page'
      ? runEsql(
          esClient,
          `${operationName}${ROUTELESS_SPAN_SUFFIX}`,
          routelessPageViewsQuery(params),
          filterOf(search)
        )
      : [],
  ]);
  if (routeless.length === 0) {
    return {
      kind: 'counted',
      ids: withinQueryLength(valuesOf(counted?.ids)),
      sessions: counted?.sessions ?? 0,
    };
  }
  return (
    (await pickFromSummaries(search, params, summaries, operationName)) ?? {
      kind: 'slice',
      slice: await readSessionSlice(search, params, operationName),
    }
  );
};

/**
 * A read of a journey's sessions: their rows, which sessions it took, to read more of the same
 * ones, and every session that reached the anchor, estimated from the share read when `sessionShare`
 * is set.
 */
interface JourneyRead {
  rows: JourneySessionRow[];
  scope: SessionScope;
  matchingSessions: number;
  sessionShare?: number;
}

/**
 * The sessions' steps from the anchor, or back from it, one row per session of the sample
 * (`pickSessions`), so a read's cost follows its sample, not its time range.
 */
const readJourney = async (
  search: ApplicationSearch,
  { direction, anchor, includeClicks, sessionSteps }: JourneyReadOptions,
  operationName: string,
  summaries?: SummariesReach | null
): Promise<JourneyRead> => {
  const { esClient, serviceName, filters, indices } = search;
  const params = { serviceName, filters, indices, direction, anchor, includeClicks, sessionSteps };
  const read = (scope: SessionScope) =>
    runEsql<JourneySessionRow>(
      esClient,
      operationName,
      journeyQuery({ ...params, ...scope }),
      filterOf(search)
    );
  const pick = await pickSessions(search, params, summaries, operationName);
  switch (pick.kind) {
    case 'counted': {
      const scope = { sessionIds: pick.ids };
      return {
        rows: pick.ids.length > 0 ? await read(scope) : [],
        scope,
        matchingSessions: pick.sessions,
      };
    }
    case 'candidates': {
      const scope = { sessionIds: pick.ids };
      const rows = await read(scope);
      // The candidates' summaries cover whole sessions: the read keeps those that reached the
      // anchor in the range, and as many of the rest do.
      const share = pick.ids.length / pick.candidates;
      return {
        rows,
        scope,
        matchingSessions: estimateOf(rows.length, share),
        ...(share < 1 && { sessionShare: share }),
      };
    }
    default: {
      const { slice } = pick;
      const scope = { sessionsBelow: slice?.below };
      const rows = await read(scope);
      const matching = rows[0]?.matching_sessions ?? 0;
      return {
        rows,
        scope,
        matchingSessions: slice ? estimateOf(matching, slice.share) : matching,
        ...(slice && { sessionShare: slice.share }),
      };
    }
  }
};

/** A count of the sessions of `slice`, as many as there are of all of them. */
const estimateFor = (count: number, slice: SessionSlice | undefined): number =>
  slice ? estimateOf(count, slice.share) : count;

/** The share of the sessions a read took, when its counts are estimated from it. */
const sessionShareOf = (sessionShare: number | undefined): { sessionShare?: number } =>
  sessionShare !== undefined ? { sessionShare } : {};

/** How far the session summaries reach (`getSummariesReachFor`), for page anchors they can pick. */
interface JourneySummariesOption {
  summaries?: SummariesReach | null;
}

/**
 * Where each click and action step of `ids` happened, and on what, by its encoded step: the most
 * frequent element tag, `data-otel-action` name and page of its events, in the sessions the steps
 * were read from (`scope`).
 */
const readStepDetails = async (
  search: ApplicationSearch,
  ids: Iterable<string>,
  scope: SessionScope = {}
): Promise<Map<string, JourneyStepDetails>> => {
  const steps = [...new Set(ids)]
    .map(decodeJourneyStep)
    .filter((step): step is JourneyStep => step !== undefined && step.type !== 'page');
  if (steps.length === 0) {
    return new Map();
  }
  const { esClient, serviceName, filters, indices } = search;
  const rows = await runEsql<StepDetailsRow>(
    esClient,
    JOURNEY_STEP_DETAILS_SPAN_NAME,
    stepDetailsQuery({ serviceName, filters, indices, steps, ...scope }),
    filterOf(search)
  );
  const details = new Map<string, JourneyStepDetails>();
  // A step's rows are its most frequent combinations, the ties in a fixed order: the first is it.
  for (const { step, tag, name, name_source: nameSource, page } of rows) {
    if (!details.has(step)) {
      details.set(step, {
        ...(tag ? { tagName: tag } : {}),
        ...(name ? { name } : {}),
        ...(name && isClickNameSource(nameSource) ? { nameSource } : {}),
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
  summaries,
  ...search
}: ApplicationSearch &
  BuildJourneyOptions &
  JourneySummariesOption &
  Pick<JourneyReadOptions, 'sessionSteps'> & {
    compareTo?: JourneyComparison;
  }): Promise<ApplicationJourneyResponse> => {
  const readOptions = { direction, anchor, includeClicks, sessionSteps };
  const options = { direction, anchor, steps, combineRepeated, includeClicks, through };
  const compareRange = compareTo && journeyComparisonRange(compareTo, search);
  // The journey compared with is read with it, so the chart waits for the slower of the two.
  const [read, compareRead] = await Promise.all([
    readJourney(search, readOptions, JOURNEY_SPAN_NAME, summaries),
    compareRange
      ? readJourney(
          { ...search, ...compareRange },
          readOptions,
          JOURNEY_COMPARISON_SPAN_NAME,
          summaries
        )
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
          matchingSessions: compareRead.matchingSessions,
          ...sessionShareOf(compareRead.sessionShare),
          ...compareJourney(model, compared),
        }
      : undefined;
  const details = await readStepDetails(
    search,
    journey.columns.flatMap(({ nodes }) => nodes.map(({ id }) => id)),
    read.scope
  );
  return {
    ...journey,
    matchingSessions: read.matchingSessions,
    ...sessionShareOf(read.sessionShare),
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
  summaries,
  ...search
}: ApplicationSearch &
  BuildJourneyOptions &
  JourneySummariesOption &
  Pick<JourneyReadOptions, 'sessionSteps'> & {
    node: JourneyNodeRef;
  }): Promise<ApplicationJourneyStepResponse> => {
  const { esClient, serviceName, indices } = search;
  const { rows } = await readJourney(
    search,
    { direction, anchor, includeClicks, sessionSteps },
    JOURNEY_STEP_SPAN_NAME,
    summaries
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
    { sessionsBelow: slice?.below }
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
    ...sessionShareOf(slice?.share),
  };
};

/** The kinds of step a funnel is built from, each listed apart so that none crowds out another. */
const SUGGESTION_KINDS = [
  { type: 'page', key: 'routes' },
  { type: 'click', key: 'clicks' },
  { type: 'action', key: 'actions' },
] as const satisfies ReadonlyArray<{
  type: JourneyStep['type'];
  key: keyof Pick<ApplicationStepSuggestionsResponse, 'routes' | 'clicks' | 'actions'>;
}>;

/**
 * What a funnel can be built from: the application's pages, clicked elements (named as Journeys
 * names them) and actions that the most sessions went through, at most `size` of each kind, from
 * a slice of the sessions when there are more than a read needs.
 */
export const getStepSuggestions = async (
  search: ApplicationSearch,
  size: number
): Promise<ApplicationStepSuggestionsResponse> => {
  const { esClient, serviceName, filters, indices } = search;
  const slice = await readSessionSlice(
    search,
    { serviceName, filters, indices, direction: DEFAULT_JOURNEY_DIRECTION, includeClicks: true },
    JOURNEY_STEP_SUGGESTIONS_SPAN_NAME
  );
  const ranked = await Promise.all(
    SUGGESTION_KINDS.map(async ({ type }) =>
      runEsql<JourneyStepRow>(
        esClient,
        `${JOURNEY_STEP_SUGGESTIONS_SPAN_NAME}_${type}`,
        journeyStepsQuery({
          serviceName,
          filters,
          indices,
          sessionsBelow: slice?.below,
          type,
          limit: size,
        }),
        filterOf(search)
      )
    )
  );
  const details = await readStepDetails(
    search,
    ranked.flatMap((rows) => rows.map(({ step }) => step)),
    { sessionsBelow: slice?.below }
  );
  const optionsOf = (rows: readonly JourneyStepRow[]): JourneyStepOption[] =>
    rows.flatMap(({ step, sessions }): JourneyStepOption[] => {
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
    });
  const [routes, clicks, actions] = ranked.map(optionsOf);
  return { serviceName, routes, clicks, actions, ...sessionShareOf(slice?.share) };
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
  summaries,
  ...search
}: ApplicationSearch &
  BuildJourneyOptions &
  JourneySummariesOption &
  Pick<JourneyReadOptions, 'sessionSteps'>): Promise<ApplicationJourneySignalsResponse> => {
  const { esClient, serviceName, indices } = search;
  const { rows, scope } = await readJourney(
    search,
    { direction, anchor, includeClicks, sessionSteps },
    JOURNEY_SIGNALS_SPAN_NAME,
    summaries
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
    scope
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

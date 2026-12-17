/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import {
  decodeJourneyStep,
  JOURNEY_WATCH_SESSIONS,
  type ApplicationJourneyResponse,
  type ApplicationJourneyStepResponse,
  type ApplicationJourneyStepsResponse,
  type JourneyNodeRef,
  type JourneyStep,
  type JourneyStepDetails,
  type JourneyStepOption,
} from '../../../common/journeys';
import { runEsql, timeFilter } from '../../lib/esql';
import { sortEnvironments } from '../../lib/helpers/environment';
import { pickerEnvironments } from '../../lib/otel/environments';
import { errorsEnvironmentsSearch } from '../errors/otel/environments_search';
import type { ApplicationSearch } from '../application_tab_route';
import { buildJourney, modelJourney, nodeVisits, type BuildJourneyOptions } from './build_journey';
import {
  journeyQuery,
  journeyStepsQuery,
  stepDetailsQuery,
  type JourneySessionRow,
  type JourneyStepRow,
  type StepDetailsRow,
} from './journey_queries';
import {
  evidenceSessionsOf,
  stepEvidenceQuery,
  toStepEvidence,
  type StepEvidenceRow,
} from './step_evidence';

export const JOURNEY_SPAN_NAME = 'get_journey';
export const JOURNEY_STEPS_SPAN_NAME = 'get_journey_steps';
export const JOURNEY_ENVIRONMENTS_SPAN_NAME = 'get_journey_environments';
export const JOURNEY_STEP_SPAN_NAME = 'get_journey_step';
export const JOURNEY_STEP_EVIDENCE_SPAN_NAME = 'get_journey_step_evidence';
export const JOURNEY_STEP_DETAILS_SPAN_NAME = 'get_journey_step_details';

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

/** The sessions' steps from the anchor, or back from it, one row per session of the sample. */
const readJourney = (
  search: ApplicationSearch,
  {
    direction,
    anchor,
    includeClicks,
  }: Pick<BuildJourneyOptions, 'direction' | 'anchor' | 'includeClicks'>,
  operationName: string
): Promise<JourneySessionRow[]> => {
  const { esClient, serviceName, filters, indices } = search;
  return runEsql<JourneySessionRow>(
    esClient,
    operationName,
    journeyQuery({ serviceName, filters, indices, direction, anchor, includeClicks }),
    filterOf(search)
  );
};

/**
 * Where each click and action step of `ids` happened, and on what, by its encoded step: the most
 * frequent element tag, `data-otel-action` name and page of its events.
 */
const readStepDetails = async (
  search: ApplicationSearch,
  ids: Iterable<string>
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
    stepDetailsQuery({ serviceName, indices, steps }),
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
  ...search
}: ApplicationSearch & BuildJourneyOptions): Promise<ApplicationJourneyResponse> => {
  const rows = await readJourney(search, { direction, anchor, includeClicks }, JOURNEY_SPAN_NAME);
  const journey = buildJourney(rows, {
    direction,
    anchor,
    steps,
    combineRepeated,
    includeClicks,
    through,
  });
  const details = await readStepDetails(
    search,
    journey.columns.flatMap(({ nodes }) => nodes.map(({ id }) => id))
  );
  return {
    ...journey,
    columns: journey.columns.map((column) => ({
      ...column,
      nodes: column.nodes.map((node) => {
        const nodeDetails = details.get(node.id);
        return nodeDetails ? { ...node, details: nodeDetails } : node;
      }),
    })),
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
  ...search
}: ApplicationSearch &
  BuildJourneyOptions & { node: JourneyNodeRef }): Promise<ApplicationJourneyStepResponse> => {
  const { esClient, serviceName, indices } = search;
  const rows = await readJourney(
    search,
    { direction, anchor, includeClicks },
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
  };
};

/**
 * The steps of an application's sessions that the most went through, for the anchor picker, and
 * its environments, for the tab's environment picker.
 */
export const getJourneySteps = async (
  search: ApplicationSearch
): Promise<ApplicationJourneyStepsResponse> => {
  const { esClient, serviceName, filters, indices } = search;
  const [rows, environmentsResponse] = await Promise.all([
    runEsql<JourneyStepRow>(
      esClient,
      JOURNEY_STEPS_SPAN_NAME,
      journeyStepsQuery({ serviceName, filters, indices }),
      filterOf(search)
    ),
    // As the Versions page lists them: the KQL query narrows the journey, not the picker.
    esClient.search(
      JOURNEY_ENVIRONMENTS_SPAN_NAME,
      errorsEnvironmentsSearch({ ...search, kuery: undefined })
    ),
  ]);
  const details = await readStepDetails(
    search,
    rows.map(({ step }) => step)
  );
  return {
    serviceName,
    environments: sortEnvironments(pickerEnvironments(environmentsResponse.aggregations)),
    steps: rows.flatMap(({ step, sessions }): JourneyStepOption[] => {
      const decoded = decodeJourneyStep(step);
      const stepDetails = details.get(step);
      return decoded
        ? [{ step: decoded, sessions, ...(stepDetails && { details: stepDetails }) }]
        : [];
    }),
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import {
  decodeJourneyStep,
  type ApplicationJourneyResponse,
  type ApplicationJourneyStepsResponse,
  type JourneyStepOption,
} from '../../../common/journeys';
import { runEsql, timeFilter } from '../../lib/esql';
import { sortEnvironments } from '../../lib/helpers/environment';
import { pickerEnvironments } from '../../lib/otel/environments';
import { errorsEnvironmentsSearch } from '../errors/otel/environments_search';
import type { ApplicationSearch } from '../application_tab_route';
import { buildJourney, type BuildJourneyOptions } from './build_journey';
import {
  journeyQuery,
  journeyStepsQuery,
  type JourneySessionRow,
  type JourneyStepRow,
} from './journey_queries';

export const JOURNEY_SPAN_NAME = 'get_journey';
export const JOURNEY_STEPS_SPAN_NAME = 'get_journey_steps';
export const JOURNEY_ENVIRONMENTS_SPAN_NAME = 'get_journey_environments';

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

/** Where an application's sessions went from the anchor, or came from to it. */
export const getJourney = async ({
  direction,
  anchor,
  steps,
  combineRepeated,
  ...search
}: ApplicationSearch & BuildJourneyOptions): Promise<ApplicationJourneyResponse> => {
  const { esClient, serviceName, filters, indices } = search;
  const rows = await runEsql<JourneySessionRow>(
    esClient,
    JOURNEY_SPAN_NAME,
    journeyQuery({ serviceName, filters, indices, direction, anchor }),
    filterOf(search)
  );
  return buildJourney(rows, { direction, anchor, steps, combineRepeated });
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
  return {
    serviceName,
    environments: sortEnvironments(pickerEnvironments(environmentsResponse.aggregations)),
    steps: rows.flatMap(({ step, sessions }): JourneyStepOption[] => {
      const decoded = decodeJourneyStep(step);
      return decoded ? [{ step: decoded, sessions }] : [];
    }),
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../common/indices';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../create_digital_experience_traced_es_client.test_helpers';
import { getScorecardReport } from './get_scorecard_report';

const HOUR = 3_600_000;

/** Every period's sessions: 10 recorded at 50% and 20 recorded in full, so 40 in all. */
const COUNTS = [
  { session_rate: 0.5, page_loads: 30, sessions: 10 },
  { session_rate: 1, page_loads: 20, sessions: 20 },
];

/**
 * The scorecard reads its KPIs and its baseline's through the real KPI queries, so counts of
 * sampled sessions are scaled there as on the Overview.
 */
describe('getScorecardReport with sampled sessions', () => {
  it('scales the counts of the period and of every baseline period to all sessions', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue({} as never);
    client.esql.query.mockImplementation(((request: { query: string }) =>
      Promise.resolve(
        esqlResponse(request.query.includes('BY session_rate') ? COUNTS : [{ load_time: 1800 }])
      )) as never);

    const report = await getScorecardReport({
      esClient,
      indices: LOCAL_INDICES,
      serviceName: 'shop',
      start: 10 * HOUR,
      end: 12 * HOUR,
    });

    const measures = report.sections.flatMap(({ measures: list }) => list);
    const sessions = measures.find(({ id }) => id === 'sessions');
    // 10 / 0.5 + 20 / 1, in the period and in each of the baseline's four.
    expect(sessions?.value).toBe(40);
    expect(sessions?.baseline).toBe(40);
    // Page loads: 30 / 0.5 + 20 / 1.
    expect(measures.find(({ id }) => id === 'pageLoads')?.value).toBe(80);
    // The KPI row's current and previous periods and the baseline's four, each with its counts query.
    expect(client.esql.query).toHaveBeenCalledTimes(12);
  });
});

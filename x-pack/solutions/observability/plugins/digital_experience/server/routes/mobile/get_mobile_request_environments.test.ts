/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import { OTEL_TRACES_INDEX } from '../../../common/otel_data';
import { timeFilter } from '../../lib/esql';
import { getMobileRequestEnvironments } from './get_mobile_request_environments';

const START = Date.parse('2026-01-01T00:00:00.000Z');
const END = Date.parse('2026-01-02T00:00:00.000Z');

describe('getMobileRequestEnvironments', () => {
  it("lists every environment of the range's request spans, most requests first", async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(
      esqlResponse([
        { docs: 5, 'service.environment': 'production' },
        { docs: 2, 'service.environment': 'staging' },
      ]) as never
    );

    const { environments } = await getMobileRequestEnvironments({
      esClient,
      indices: [OTEL_TRACES_INDEX, `eu-west:${OTEL_TRACES_INDEX}`],
      serviceName: 'shop-mobile',
      start: START,
      end: END,
    });

    expect(environments).toEqual(['production', 'staging']);
    expect(client.esql.query).toHaveBeenCalledTimes(1);
    const [[request]] = client.esql.query.mock.calls;
    expect(request.query).toContain(`FROM ${OTEL_TRACES_INDEX}, eu-west:${OTEL_TRACES_INDEX}`);
    expect(request.query).toContain('BY `service.environment`');
    expect(request.filter).toEqual(timeFilter(START, END, undefined));
    expect(request.query).not.toContain('KQL(');
    // The spans the tab counts, without grouping them per request first.
    expect(request.query).toContain('WHERE span_id IS NOT NULL');
    expect(request.query).not.toContain('BY trace_id');
    expect(request.query).not.toContain('URI_PARTS');
  });
});

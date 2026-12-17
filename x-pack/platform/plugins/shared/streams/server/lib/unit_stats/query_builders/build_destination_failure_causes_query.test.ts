/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildDestinationFailureCausesQuery } from './build_destination_failure_causes_query';

const window = { start: '2026-10-20T10:00:00.000Z', end: '2026-10-20T10:15:00.000Z' };

describe('buildDestinationFailureCausesQuery', () => {
  it('splits each failed item, counted once, by what the exporter reported of it', () => {
    const query = buildDestinationFailureCausesQuery({
      unitId: 'default',
      window,
      ids: ['es-prod'],
    }).print('basic');

    expect(query).toContain('WHERE scope.attributes.streams.destination.id IN ("es-prod")');
    expect(query).toContain(
      'WHERE attributes.outcome != "success" AND (attributes.outcome != "failure_store" OR attributes.failure_store == "used")'
    );
    expect(query).toContain(
      'BY id = scope.attributes.streams.destination.id, collection = attributes.db.collection.name, reason = attributes.error.type, status_code = attributes.http.response.status_code, outcome = attributes.outcome'
    );
    expect(query).toContain(
      'KEEP id, collection, reason, status_code, outcome, failed_rate | SORT failed_rate DESC | LIMIT 10000'
    );
  });
});

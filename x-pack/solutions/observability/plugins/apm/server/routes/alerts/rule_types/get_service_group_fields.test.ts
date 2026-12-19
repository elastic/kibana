/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getApmAlertSourceFields,
  getApmAlertSourceFieldsAgg,
  flattenSourceDoc,
} from './get_apm_alert_source_fields';

const mockSourceObj = {
  service: {
    name: 'testbeans',
    environment: 'testing',
    language: {
      name: 'typescript',
    },
  },
  container: {
    id: 'my-container',
  },
  host: {
    name: 'my-host',
  },
  labels: {
    team: 'test',
    event: ['event-0', 'event-1'],
  },
  agent: {
    name: 'nodejs',
  },
};

const mockBucket = {
  source_fields: {
    hits: {
      hits: [{ _source: mockSourceObj }],
    },
  },
};

describe('getSourceFields', () => {
  it('should return a flattened record of fields and values for a given bucket except for labels', () => {
    const result = getApmAlertSourceFields(mockBucket);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "agent.name": "nodejs",
        "container.id": "my-container",
        "host.name": "my-host",
        "labels": Object {
          "event": Array [
            "event-0",
            "event-1",
          ],
          "team": "test",
        },
        "service.environment": "testing",
        "service.language.name": "typescript",
        "service.name": "testbeans",
      }
    `);
  });
});

describe('getSourceFieldsAgg', () => {
  it('should create a agg for specific source fields', () => {
    const agg = getApmAlertSourceFieldsAgg();
    expect(agg).toMatchInlineSnapshot(`
      Object {
        "source_fields": Object {
          "top_hits": Object {
            "_source": Object {
              "includes": Array [
                "agent.name",
                "service.name",
                "service.environment",
                "service.language.name",
                "labels",
                "resource.attributes",
              ],
            },
            "size": 1,
          },
        },
      }
    `);
  });

  it('should accept options for top_hits options', () => {
    const agg = getApmAlertSourceFieldsAgg({
      sort: [{ 'transaction.duration.us': { order: 'desc' } }],
    });
    expect(agg).toMatchInlineSnapshot(`
      Object {
        "source_fields": Object {
          "top_hits": Object {
            "_source": Object {
              "includes": Array [
                "agent.name",
                "service.name",
                "service.environment",
                "service.language.name",
                "labels",
                "resource.attributes",
              ],
            },
            "size": 1,
            "sort": Array [
              Object {
                "transaction.duration.us": Object {
                  "order": "desc",
                },
              },
            ],
          },
        },
      }
    `);
  });
});

describe('flattenSourceDoc', () => {
  it('should flatten a given nested object with dot delim paths as keys except for labels', () => {
    const result = flattenSourceDoc(mockSourceObj);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "agent.name": "nodejs",
        "container.id": "my-container",
        "host.name": "my-host",
        "labels": Object {
          "event": Array [
            "event-0",
            "event-1",
          ],
          "team": "test",
        },
        "service.environment": "testing",
        "service.language.name": "typescript",
        "service.name": "testbeans",
      }
    `);
  });

  it('should flatten OpenTelemetry resource attributes into dot delimited keys and keep arrays intact', () => {
    const result = flattenSourceDoc({
      resource: { attributes: { service: { namespace: 'shop' }, tags: ['a', 'b'] } },
    });
    expect(result).toEqual({
      'resource.attributes.service.namespace': 'shop',
      'resource.attributes.tags': ['a', 'b'],
    });
  });
});

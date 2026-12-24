/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromKeyValues } from '../otlp/values';
import { createSeededRandom } from '../random';
import { createFieldsEngine } from './engine';
import { createSchemaApplication, formatLogfmt } from './schema_application';
import type { FieldsSpec } from './spec';

const START = Date.UTC(2026, 11, 16, 10, 0, 0);

const run = (spec: Partial<FieldsSpec>) => {
  const random = createSeededRandom(4);
  const full: FieldsSpec = { fields: [], cases: [], ...spec };
  const fields = createFieldsEngine(full, random);
  const application = createSchemaApplication({
    spec: full,
    fields,
    eventsPerInterval: 8,
    intervalMs: 1000,
    random,
  });
  return { application, fields, intervals: application.runInterval(START, 0) };
};

describe('formatLogfmt', () => {
  it('writes fields as key=value pairs, quoting what has spaces', () => {
    expect(formatLogfmt({ user: 'ada', note: 'two words', sizes: [1, 2], ok: true })).toBe(
      'user=ada note="two words" sizes=[1,2] ok=true'
    );
  });
});

describe('createSchemaApplication', () => {
  it('describes the service the file names, with defaults for what it leaves out', () => {
    expect(run({}).application).toMatchObject({
      entryService: 'custom-app',
      bulkIndex: 'logs-custom.events-default',
    });
    expect(
      run({ service: { name: 'auth', index: 'logs-auth-default' } }).application
    ).toMatchObject({ entryService: 'auth', bulkIndex: 'logs-auth-default' });
  });

  it('logs, traces, measures and documents every event, in production and staging', () => {
    const { intervals } = run({ fields: [{ name: 'tier', values: ['free', 'pro'] }] });
    const [production, staging] = intervals;

    expect(production.logs).toHaveLength(8);
    expect(production.requests).toHaveLength(8);
    expect(production.documents).toHaveLength(8);
    expect(staging.logs).toHaveLength(2);
    expect(fromKeyValues(staging.resources.get('custom-app').attributes)).toEqual({
      'service.name': 'custom-app',
      'service.version': '1.0.0',
      'deployment.environment.name': 'staging',
    });
    expect(production.measurements[0].operations.map(({ attributes }) => attributes)).toEqual(
      expect.arrayContaining([{ tier: 'free' }, { tier: 'pro' }])
    );
  });

  it('gives the record, the span and the document of an event the same fields and trace', () => {
    const { intervals } = run({
      service: { name: 'auth', operation: 'authenticate' },
      body: 'login by {{user}}',
      fields: [
        { name: 'user', type: 'string', prefix: 'user-', cardinality: 50 },
        { name: 'team', scope: 'resource', value: 'identity' },
      ],
    });
    const [{ logs, requests, documents }] = intervals;
    const [{ record, resourceAttributes }] = logs;
    const [{ traceId, spans }] = requests;
    const [document] = documents;
    const { user } = fromKeyValues(record.attributes);

    expect(user).toMatch(/^user-\d\d$/);
    expect(record).toMatchObject({
      traceId,
      spanId: spans[0].spanId,
      body: { stringValue: `login by ${user}` },
      severityText: 'INFO',
    });
    expect(fromKeyValues(resourceAttributes)).toMatchObject({ team: 'identity' });
    expect(spans[0]).toMatchObject({
      name: 'authenticate',
      kind: 'internal',
      failed: false,
      attributes: { user },
    });
    expect(document).toMatchObject({
      message: `login by ${user}`,
      'log.level': 'info',
      'service.name': 'auth',
      'service.environment': 'production',
      'trace.id': traceId,
      team: 'identity',
      user,
    });
    expect(Object.keys(document)).toHaveLength(9);
  });

  it('writes the fields as the message when the file gives none, and fails errors', () => {
    const { intervals, fields } = run({
      fields: [{ name: 'code', value: 7 }],
      cases: [{ name: 'broken', weight: 1, level: 'error' }],
    });
    const [{ logs, requests, documents }] = intervals;

    expect(logs[0].record).toMatchObject({
      body: { stringValue: 'code=7' },
      severityText: 'ERROR',
    });
    expect(requests[0].spans[0].failed).toBe(true);
    expect([logs[0], requests[0].spans[0], documents[0]].map(fields.caseOf)).toEqual([
      'broken',
      'broken',
      'broken',
    ]);
  });
});

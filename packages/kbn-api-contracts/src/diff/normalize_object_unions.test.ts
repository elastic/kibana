/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { buildRequestBodyIndex } from './build_request_body_index';
import { normalizeObjectUnions } from './normalize_object_unions';

const interval = {
  type: 'object',
  additionalProperties: false,
  properties: { interval: { type: 'string' } },
  required: ['interval'],
};
const rrule = {
  type: 'object',
  additionalProperties: false,
  properties: { rrule: { type: 'string' } },
  required: ['rrule'],
};

const spec = (schedule: object) => ({
  openapi: '3.0.0',
  info: {},
  components: { schemas: { Rule: { properties: { schedule } } } },
});

describe('normalizeObjectUnions', () => {
  it.each(['anyOf', 'oneOf'])(
    'wraps the original in %s without copying annotations or unrelated changes',
    (keyword) => {
      const retained = {
        ...interval,
        description: 'Original schedule',
        properties: { interval: { type: 'string', 'x-kibana-planned-max-length': 100 } },
      };
      const base = spec(interval);
      const current = spec({ [keyword]: [rrule, retained], description: 'Schedule' });
      Object.assign(base.components.schemas.Rule.properties, { removed: { type: 'string' } });

      expect(normalizeObjectUnions(base, current, new Map())).toEqual({ count: 1, entries: [] });
      expect(base.components.schemas.Rule.properties).toEqual({
        schedule: { [keyword]: [interval] },
        removed: { type: 'string' },
      });
      expect(current.components.schemas.Rule.properties.schedule).toEqual({
        [keyword]: [rrule, retained],
        description: 'Schedule',
      });
    }
  );

  it('flags possible overlap only for request consumers, including inline schemas', () => {
    const document = (schedule: object) => {
      const body = (schema: object) => ({ content: { 'application/json': { schema } } });
      return {
        ...spec(schedule),
        paths: {
          '/rules': {
            post: { requestBody: body({ $ref: '#/components/schemas/Rule' }) },
            put: { requestBody: body(schedule) },
            get: { responses: { 200: body(schedule) } },
          },
        },
      };
    };
    const current = document({ oneOf: [interval, { type: 'object' }] });
    const result = normalizeObjectUnions(
      document(interval),
      current,
      buildRequestBodyIndex(current)
    );
    expect(result.count).toBe(0);
    expect(result.entries).toEqual([
      expect.objectContaining({
        id: 'kbn:request-one-of-possible-overlap',
        level: 3,
        operation: 'POST',
        path: '/rules',
        source: '/components/schemas/Rule/properties/schedule',
      }),
      expect.objectContaining({
        operation: 'PUT',
        path: '/rules',
        source: '/paths/~1rules/put/requestBody/content/application~1json/schema',
      }),
    ]);
  });

  it('allows overlapping anyOf alternatives inside an inline schema', () => {
    const inline = (schema: object) => ({
      openapi: '3.0.0',
      info: {},
      paths: { '/rules': { post: { parameters: [{ schema }] } } },
    });
    const base = inline(interval);
    expect(
      normalizeObjectUnions(base, inline({ anyOf: [interval, { type: 'object' }] }), new Map())
        .count
    ).toBe(1);
    expect(base).toEqual(inline({ anyOf: [interval] }));
  });

  it.each([
    ['replacement', rrule],
    [
      'tightened validation',
      { ...interval, properties: { interval: { type: 'string', maxLength: 100 } } },
    ],
    [
      'new required field',
      {
        ...interval,
        required: ['interval', 'other'],
        properties: { ...interval.properties, other: { type: 'string' } },
      },
    ],
  ] as const)('retains the base for oasdiff to detect a %s', (_, changed) => {
    const base = spec(interval);
    const current = spec({ anyOf: [changed, { type: 'object' }] });
    expect(normalizeObjectUnions(base, current, new Map()).count).toBe(1);
    expect(base).toEqual(spec({ anyOf: [interval] }));
    expect(current).toEqual(spec({ anyOf: [changed, { type: 'object' }] }));
  });

  it.each([
    ['overlapping alternatives', { oneOf: [interval, { type: 'object' }] }],
    [
      'nullable alternatives',
      {
        oneOf: [
          { ...interval, nullable: true },
          { ...rrule, nullable: true },
        ],
      },
    ],
    ['referenced branch', { anyOf: [interval, { $ref: '#/components/schemas/Rule' }] }],
    ['mixed types', { anyOf: [interval, { type: 'string' }] }],
  ] as const)('does not normalize %s', (_, current) => {
    const base = spec(interval);
    expect(normalizeObjectUnions(base, spec(current), new Map())).toEqual({
      count: 0,
      entries: [],
    });
    expect(base).toEqual(spec(interval));
  });
});

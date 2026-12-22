/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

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
    'preserves the exact matching %s branch and unrelated changes',
    (keyword) => {
      const retained = {
        ...interval,
        description: 'Original schedule',
        properties: { interval: { type: 'string', 'x-kibana-planned-max-length': 100 } },
      };
      const base = spec(interval);
      const current = spec({ [keyword]: [rrule, retained], description: 'Schedule' });
      Object.assign(base.components.schemas.Rule.properties, { removed: { type: 'string' } });

      expect(normalizeObjectUnions(base, current)).toBe(1);
      expect(base.components.schemas.Rule.properties).toEqual({
        schedule: { [keyword]: [retained] },
        removed: { type: 'string' },
      });
      expect(current.components.schemas.Rule.properties.schedule).toEqual({
        [keyword]: [rrule, retained],
        description: 'Schedule',
      });
    }
  );

  it('allows overlapping anyOf alternatives inside an inline schema', () => {
    const inline = (schema: object) => ({
      openapi: '3.0.0',
      info: {},
      paths: { '/rules': { post: { parameters: [{ schema }] } } },
    });
    const base = inline(interval);
    expect(normalizeObjectUnions(base, inline({ anyOf: [interval, { type: 'object' }] }))).toBe(1);
    expect(base).toEqual(inline({ anyOf: [interval] }));
  });

  it.each([
    ['overlapping alternatives', { oneOf: [interval, { type: 'object' }] }],
    ['missing branch', { anyOf: [rrule, { type: 'object' }] }],
    ['wrapper restriction', { anyOf: [interval, rrule], maxProperties: 0 }],
    ['new required field', { anyOf: [{ ...interval, required: ['interval', 'other'] }, rrule] }],
    [
      'real length limit',
      {
        anyOf: [
          { ...interval, properties: { interval: { type: 'string', maxLength: 100 } } },
          rrule,
        ],
      },
    ],
    ['referenced branch', { anyOf: [interval, { $ref: '#/components/schemas/Rule' }] }],
    [
      'property named description',
      {
        anyOf: [
          { ...interval, properties: { ...interval.properties, description: { type: 'string' } } },
          rrule,
        ],
      },
    ],
  ] as const)('leaves %s for oasdiff', (_, current) => {
    const base = spec(interval);
    expect(normalizeObjectUnions(base, spec(current))).toBe(0);
    expect(base).toEqual(spec(interval));
  });
});

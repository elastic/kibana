/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromJSONSchema } from '@kbn/zod/v4/from_json_schema';

import { generateValue } from './generate_from_schema';
import { createRandomSource } from './random';
import type { JsonSchema } from './types';

// The Alert Triage batch reply schema (alert_analysis_workflow.yaml `batch_reply_schema`),
// wrapped the way `ai.prompt` wraps it for the `extract_structured_response` tool.
const triageToolParameters: JsonSchema = {
  type: 'object',
  properties: {
    response: {
      type: 'object',
      properties: {
        verdicts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', maxLength: 512 },
              classification: {
                type: 'string',
                enum: ['false_positive', 'true_positive', 'inconclusive'],
              },
              confidence_score: { type: 'number', minimum: 0, maximum: 1 },
              rationale: { type: 'string', maxLength: 500 },
              contributing_factors: {
                type: 'array',
                maxItems: 3,
                items: { type: 'string', maxLength: 100 },
              },
            },
            required: ['id', 'classification', 'confidence_score', 'rationale'],
          },
        },
        batch_summary: { type: 'string', maxLength: 600 },
      },
      required: ['verdicts', 'batch_summary'],
    },
  },
  required: ['response'],
};

const validate = (schema: JsonSchema, value: ReturnType<typeof generateValue>) => {
  const zodSchema = fromJSONSchema({ ...schema });
  if (!zodSchema) {
    throw new Error('Could not convert the JSON schema');
  }
  return zodSchema.safeParse(value);
};

describe('generateValue', () => {
  const ids = ['alert-1', 'alert-2', 'alert-3'];

  it('builds triage verdicts that pass tool call validation, one per alert', () => {
    const value = generateValue(triageToolParameters, { ids, random: createRandomSource(1) });

    expect(validate(triageToolParameters, value).success).toBe(true);
    expect(value).toMatchObject({
      response: {
        verdicts: ids.map((id) => ({ id })),
      },
    });
  });

  it('fills id arrays from the prompt ids', () => {
    const schema: JsonSchema = {
      type: 'object',
      properties: { alertIds: { type: 'array', items: { type: 'string' } } },
      required: ['alertIds'],
    };

    expect(generateValue(schema, { ids, random: createRandomSource(1) })).toEqual({
      alertIds: ids,
    });
  });

  it('respects array, string and number bounds', () => {
    const schema: JsonSchema = {
      type: 'object',
      properties: {
        tags: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'string', maxLength: 5 } },
        code: { type: 'string', minLength: 40 },
        count: { type: 'integer', minimum: 3, maximum: 7 },
      },
    };

    for (let seed = 0; seed < 20; seed++) {
      const value = generateValue(schema, { ids: [], random: createRandomSource(seed) });
      expect(validate(schema, value).success).toBe(true);
    }
  });

  it('keeps numbers inside exclusive and narrow bounds', () => {
    const schema: JsonSchema = {
      type: 'object',
      properties: {
        positive: { type: 'integer', exclusiveMinimum: 0, maximum: 1 },
        below: { type: 'integer', minimum: 0, exclusiveMaximum: 1 },
        narrow: { type: 'number', minimum: 0.001, maximum: 0.002 },
        open: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 0.01 },
      },
    };

    for (let seed = 0; seed < 20; seed++) {
      const value = generateValue(schema, { ids: [], random: createRandomSource(seed) });
      expect(validate(schema, value).success).toBe(true);
      expect(value).toMatchObject({ positive: 1, below: 0 });
    }
  });

  it('repeats prompt ids to reach minItems', () => {
    const schema: JsonSchema = {
      type: 'object',
      properties: {
        alert_ids: { type: 'array', minItems: 2, items: { type: 'string' } },
        verdicts: {
          type: 'array',
          minItems: 2,
          items: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
        },
      },
      required: ['alert_ids', 'verdicts'],
    };

    const value = generateValue(schema, { ids: ['alert-1'], random: createRandomSource(1) });

    expect(validate(schema, value).success).toBe(true);
    expect(value).toMatchObject({
      alert_ids: ['alert-1', 'alert-1'],
      verdicts: [{ id: 'alert-1' }, { id: 'alert-1' }],
    });
  });

  it('leaves out optional properties that hold ids, and fills the other optional ones', () => {
    // The FP/TP analysis shape: cited claims are checked against evidence the mock never saw.
    const schema: JsonSchema = {
      type: 'object',
      properties: {
        verdict: { enum: ['true_positive', 'false_positive', 'inconclusive'] },
        rationale_markdown: { type: 'string' },
        claims: {
          type: 'object',
          properties: {
            world: {
              type: 'array',
              items: {
                type: 'object',
                properties: { id: { type: 'string' }, source: { enum: ['raw_event'] } },
                required: ['id', 'source'],
              },
            },
          },
        },
        remove_alert_ids: { type: 'array', items: { type: 'string' } },
        iocs: {
          type: 'object',
          properties: { shas: { type: 'array', items: { type: 'string' } } },
        },
      },
      required: ['verdict'],
    };

    const value = generateValue(schema, { ids, random: createRandomSource(1) });

    expect(validate(schema, value).success).toBe(true);
    expect(Object.keys(value as object).sort()).toEqual(['iocs', 'rationale_markdown', 'verdict']);
  });

  it('treats every property of an object without `required` as optional', () => {
    // The Attack Discovery gate shape: listing candidates in `remove_alert_ids` drops them.
    const schema: JsonSchema = {
      type: 'object',
      properties: {
        remove_alert_ids: { type: 'array', items: { type: 'string' } },
        added_alert_ids: { type: 'array', items: { type: 'string' } },
        additional_context: { type: 'string' },
      },
    };

    const value = generateValue(schema, { ids, random: createRandomSource(1) });

    expect(Object.keys(value as object)).toEqual(['additional_context']);
  });

  it('always fills the `response` property of the ai.prompt wrapper', () => {
    const schema: JsonSchema = {
      type: 'object',
      properties: {
        response: {
          type: 'object',
          properties: {
            verdicts: {
              type: 'array',
              items: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
            },
          },
          required: ['verdicts'],
        },
      },
    };

    expect(generateValue(schema, { ids: ['alert-1'], random: createRandomSource(1) })).toEqual({
      response: { verdicts: [{ id: 'alert-1' }] },
    });
  });

  it('handles const, anyOf with null, allOf and booleans', () => {
    const schema: JsonSchema = {
      type: 'object',
      properties: {
        kind: { const: 'summary' },
        note: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        merged: {
          allOf: [
            { type: 'object', properties: { a: { type: 'string' } } },
            { type: 'object', properties: { b: { type: 'number' } } },
          ],
        },
        propose: { type: 'boolean' },
      },
    };

    const value = generateValue(schema, { ids: [], random: createRandomSource(1) });

    expect(value).toMatchObject({
      kind: 'summary',
      note: expect.any(String),
      merged: { a: expect.any(String), b: expect.any(Number) },
      propose: false,
    });
  });
});

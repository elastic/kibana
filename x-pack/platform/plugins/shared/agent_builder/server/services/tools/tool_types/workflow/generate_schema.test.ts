/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import type { WorkflowDetailDto } from '@kbn/workflows/types/v1';
import { generateSchema } from './generate_schema';

function buildWorkflow(overrides: Partial<WorkflowDetailDto> = {}): WorkflowDetailDto {
  return {
    id: 'wf-test',
    name: 'Test workflow',
    enabled: true,
    createdAt: '2020-01-01T00:00:00.000Z',
    createdBy: 'test',
    lastUpdatedAt: '2020-01-01T00:00:00.000Z',
    lastUpdatedBy: 'test',
    yaml: '',
    valid: true,
    definition: {
      name: 'Test',
      version: '1',
      enabled: true,
      steps: [],
      triggers: [{ type: 'manual' }],
      inputs: [],
    },
    ...overrides,
  } as WorkflowDetailDto;
}

describe('generateSchema', () => {
  it('maps normalized choice (string + enum) to a Zod enum so tool JSON Schema lists allowed strings', () => {
    const workflow = buildWorkflow({
      definition: {
        name: 'Test',
        version: '1',
        enabled: true,
        steps: [],
        triggers: [
          {
            type: 'manual',
            inputs: [
              {
                name: 'tool_name',
                type: 'choice' as const,
                options: ['search_code', 'search_repositories'],
                description: 'Tool to use',
                required: true,
              },
            ],
          },
        ],
      } as WorkflowDetailDto['definition'],
    });

    const schema = generateSchema({ workflow });
    const jsonSchema = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });

    expect(jsonSchema.properties?.tool_name).toMatchObject({
      type: 'string',
      enum: ['search_code', 'search_repositories'],
      description: 'Tool to use',
    });
  });

  it('maps plain string inputs without enum to an unrestricted string', () => {
    const workflow = buildWorkflow({
      definition: {
        name: 'Test',
        version: '1',
        enabled: true,
        steps: [],
        triggers: [
          {
            type: 'manual',
            inputs: [
              {
                name: 'query',
                type: 'string' as const,
                required: false,
              },
            ],
          },
        ],
      } as WorkflowDetailDto['definition'],
    });

    const schema = generateSchema({ workflow });
    const jsonSchema = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });

    expect(jsonSchema.properties?.query).toMatchObject({ type: 'string' });
    expect(jsonSchema.properties?.query).not.toHaveProperty('enum');
  });

  it('maps legacy root-level inputs to workflow tool parameters', () => {
    const workflow = buildWorkflow({
      definition: {
        name: 'Test',
        version: '1',
        enabled: true,
        steps: [],
        triggers: [{ type: 'manual' }],
        inputs: [
          {
            name: 'query',
            type: 'string' as const,
            required: true,
            description: 'Search query',
          },
          {
            name: 'limit',
            type: 'number' as const,
            required: false,
          },
        ],
      } as WorkflowDetailDto['definition'],
    });

    const schema = generateSchema({ workflow });
    const jsonSchema = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });

    expect(jsonSchema.properties?.query).toMatchObject({
      type: 'string',
      description: 'Search query',
    });
    expect(jsonSchema.properties?.limit).toMatchObject({ type: 'number' });
    expect(jsonSchema.required).toContain('query');
    expect(jsonSchema.required).not.toContain('limit');
  });

  it('maps JSON Schema object inputs with string enum to the same enum list', () => {
    const workflow = buildWorkflow({
      definition: {
        name: 'Test',
        version: '1',
        enabled: true,
        steps: [],
        triggers: [
          {
            type: 'manual',
            inputs: {
              properties: {
                status: {
                  type: 'string',
                  enum: ['active', 'inactive'],
                },
              },
              required: ['status'],
            },
          },
        ],
      },
    });

    const schema = generateSchema({ workflow });
    const jsonSchema = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });

    expect(jsonSchema.properties?.status).toMatchObject({
      type: 'string',
      enum: ['active', 'inactive'],
    });
  });

  it('lists the fields of if/then/else branches as optional parameters', () => {
    const workflow = buildWorkflow({
      definition: {
        name: 'Test',
        version: '1',
        enabled: true,
        steps: [],
        triggers: [
          {
            type: 'manual',
            inputs: {
              properties: { kind: { type: 'string', enum: ['bug', 'idea'] } },
              required: ['kind'],
              if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
              then: {
                properties: { steps: { type: 'string', description: 'How to reproduce' } },
                required: ['steps'],
              },
            },
          },
        ],
      } as WorkflowDetailDto['definition'],
    });

    const jsonSchema = z.toJSONSchema(generateSchema({ workflow }), { io: 'input' });

    expect(jsonSchema.properties?.steps).toMatchObject({
      type: 'string',
      description: 'How to reproduce Required when `kind` is `bug`.',
    });
    expect(jsonSchema.required).toEqual(['kind']);
  });

  it('says when a branch requires a field', () => {
    const workflow = buildWorkflow({
      definition: {
        name: 'Test',
        version: '1',
        enabled: true,
        steps: [],
        triggers: [
          {
            type: 'manual',
            inputs: {
              properties: { kind: { type: 'string' }, count: { type: 'number' } },
              allOf: [
                {
                  if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
                  then: { properties: { steps: { type: 'string' } } },
                  else: { properties: { use_case: { type: 'string' } }, required: ['use_case'] },
                },
                {
                  if: { properties: { count: { minimum: 10 } }, required: ['count'] },
                  then: { required: ['steps'] },
                },
              ],
            },
          },
        ],
      } as WorkflowDetailDto['definition'],
    });

    const { properties } = z.toJSONSchema(generateSchema({ workflow }), { io: 'input' });

    expect(properties?.use_case).toMatchObject({ description: 'Required unless `kind` is `bug`.' });
    expect(properties?.steps).toMatchObject({
      description: 'Required when a condition on other fields is met.',
    });
    expect(properties?.kind).not.toHaveProperty('description');
  });

  it('gives the generic hint when the `if` has more than `const` matches', () => {
    const workflow = buildWorkflow({
      definition: {
        name: 'Test',
        version: '1',
        enabled: true,
        steps: [],
        triggers: [
          {
            type: 'manual',
            inputs: {
              properties: { kind: { type: 'string' }, approved: { type: 'boolean' } },
              if: { properties: { kind: { const: 'bug' } }, required: ['kind', 'approved'] },
              then: { properties: { steps: { type: 'string' } } },
              else: { properties: { reason: { type: 'string' } }, required: ['reason'] },
            },
          },
        ],
      } as WorkflowDetailDto['definition'],
    });

    const { properties } = z.toJSONSchema(generateSchema({ workflow }), { io: 'input' });

    expect(properties?.reason).toMatchObject({
      description: 'Required when a condition on other fields is not met.',
    });
  });

  it('keeps root field schemas and leaves branch defaults to the run', () => {
    const workflow = buildWorkflow({
      definition: {
        name: 'Test',
        version: '1',
        enabled: true,
        steps: [],
        triggers: [
          {
            type: 'manual',
            inputs: {
              properties: {
                kind: { type: 'string' },
                config: { type: 'object' },
                headers: { type: 'object', additionalProperties: { type: 'string' } },
              },
              if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
              then: {
                properties: {
                  config: { properties: { value: { type: 'string' } } },
                  headers: { properties: { 'x-bug': { type: 'string' } } },
                  severity: { type: 'string', default: 'low' },
                },
              },
              else: { properties: { config: { properties: { value: { type: 'number' } } } } },
            },
          },
        ],
      } as WorkflowDetailDto['definition'],
    });

    const parsed = generateSchema({ workflow }).parse({
      kind: 'idea',
      config: { value: 42 },
      headers: { accept: 'json' },
    });

    expect(parsed).toEqual({ kind: 'idea', config: { value: 42 }, headers: { accept: 'json' } });
  });

  it('leaves a root default to the run when a branch sets its own default', () => {
    const workflow = buildWorkflow({
      definition: {
        name: 'Test',
        version: '1',
        enabled: true,
        steps: [],
        triggers: [
          {
            type: 'manual',
            inputs: {
              properties: {
                kind: { type: 'string' },
                severity: { type: 'string', default: 'medium' },
                team: { type: 'string', default: 'core' },
              },
              if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
              then: { properties: { severity: { default: 'low' } } },
            },
          },
        ],
      } as WorkflowDetailDto['definition'],
    });

    expect(generateSchema({ workflow }).parse({ kind: 'bug' })).toEqual({
      kind: 'bug',
      team: 'core',
    });
  });

  it('does not require a field that has a default', () => {
    const workflow = buildWorkflow({
      definition: {
        name: 'Test',
        version: '1',
        enabled: true,
        steps: [],
        triggers: [
          {
            type: 'manual',
            inputs: {
              properties: {
                kind: { type: 'string' },
                severity: { type: 'string', default: 'medium' },
              },
              required: ['kind', 'severity'],
              if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
              then: { properties: { severity: { default: 'low' } } },
            },
          },
        ],
      } as WorkflowDetailDto['definition'],
    });

    expect(generateSchema({ workflow }).safeParse({ kind: 'idea' }).success).toBe(true);
    expect(generateSchema({ workflow }).safeParse({}).success).toBe(false);
  });

  it('does not require a root field whose default a branch gives', () => {
    const workflow = buildWorkflow({
      definition: {
        name: 'Test',
        version: '1',
        enabled: true,
        steps: [],
        triggers: [
          {
            type: 'manual',
            inputs: {
              properties: { kind: { type: 'string' }, severity: { type: 'string' } },
              required: ['kind', 'severity'],
              if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
              then: { properties: { severity: { default: 'low' } } },
            },
          },
        ],
      } as WorkflowDetailDto['definition'],
    });

    expect(generateSchema({ workflow }).safeParse({ kind: 'bug' }).success).toBe(true);
    expect(generateSchema({ workflow }).safeParse({}).success).toBe(false);
  });

  it('keeps the nested fields that a branch adds to a root object', () => {
    const workflow = buildWorkflow({
      definition: {
        name: 'Test',
        version: '1',
        enabled: true,
        steps: [],
        triggers: [
          {
            type: 'manual',
            inputs: {
              properties: {
                kind: { type: 'string' },
                config: { type: 'object', properties: { name: { type: 'string' } } },
              },
              if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
              then: {
                properties: { config: { properties: { email: { type: 'string' } } } },
              },
            },
          },
        ],
      } as WorkflowDetailDto['definition'],
    });

    const schema = generateSchema({ workflow });
    const jsonSchema = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });

    expect(schema.parse({ kind: 'bug', config: { name: 'a', email: 'a@example.com' } })).toEqual({
      kind: 'bug',
      config: { name: 'a', email: 'a@example.com' },
    });
    expect(
      Object.keys((jsonSchema.properties?.config as { properties?: object }).properties ?? {})
    ).toEqual(['name', 'email']);
  });
});

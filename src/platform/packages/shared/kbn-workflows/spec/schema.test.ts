/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import type { CollisionStrategy, ConcurrencySettings } from './schema';
import {
  AWAIT_EXECUTIONS_SOURCE_MESSAGE,
  BaseConnectorStepSchema,
  BuiltInStepTypes,
  CollisionStrategySchema,
  ConcurrencySettingsSchema,
  DataSetStepSchema,
  DEFAULT_PARALLEL_MAX_CONCURRENCY,
  DEPRECATED_WORKFLOW_SETTINGS_KEYS,
  DurationSchema,
  DYNAMIC_TIMEOUT_TEMPLATE_MAX_LENGTH,
  DynamicTimeoutSchema,
  ElasticsearchStepSchema,
  EventTimestampSchema,
  getSectionStepSchema,
  HITL_HTTP_DESTINATION_ERROR,
  IfStepSchema,
  KibanaStepSchema,
  LIQUID_MEMORY_LIMIT_MAX,
  LIQUID_PARSE_LIMIT_MAX,
  LIQUID_RENDER_LIMIT_MAX,
  PARALLEL_BRANCH_NAMES_UNIQUE_MESSAGE,
  PARALLEL_MODE_REFINEMENT_MESSAGE,
  ParallelStepSchema,
  SectionStepSchema,
  TimeoutPropSchema,
  WaitForApprovalChannelsSchema,
  WaitForApprovalStepSchema,
  WaitForInputChannelsSchema,
  WaitForInputStepSchema,
  WaitStepSchema,
  WORKFLOW_AWAIT_EXECUTIONS_MAX_IDS,
  WorkflowAwaitExecutionsStepSchema,
  WorkflowExecuteAsyncStepSchema,
  WorkflowExecuteStepSchema,
  WorkflowFailStepSchema,
  WorkflowOutputStepSchema,
  WorkflowSchema,
  WorkflowSchemaForAutocomplete,
  WorkflowSettingsSchema,
} from './schema';
import { BaseEventSchema } from './schema/common/base_event';
import { JsonModelSchema } from './schema/common/json_model_schema';
import { isManualTrigger } from './schema/triggers/manual_trigger_schema';
import {
  IF_CONDITION_MAX_LENGTH,
  SECTION_DESCRIPTION_MAX_LENGTH,
  SECTION_TITLE_MAX_LENGTH,
  WORKFLOW_RUN_NAME_MAX_LENGTH,
} from '../common/constants';
import { MAX_DURATION_LENGTH } from '../common/utils/duration/duration';
import { getShape } from '../common/utils/zod';

describe('run-name', () => {
  const workflow = {
    name: 'Deploy',
    triggers: [{ type: 'manual' }],
    steps: [{ name: 'log', type: 'console', with: { message: 'done' } }],
  };

  it.each(['Deploy staging', 'Deploy {{ inputs.target }}', '', '   '])(
    'preserves the optional template %j',
    (runName) => {
      const definition = { ...workflow, 'run-name': runName };
      expect(WorkflowSchema.parse(definition)['run-name']).toBe(runName);
      expect(WorkflowSchemaForAutocomplete.parse(definition)['run-name']).toBe(runName);
    }
  );

  it('allows workflows without a run name', () => {
    expect(WorkflowSchema.parse(workflow)['run-name']).toBeUndefined();
  });

  it.each([123, {}, 'x'.repeat(WORKFLOW_RUN_NAME_MAX_LENGTH + 1)])(
    'rejects an invalid run name',
    (runName) => {
      expect(WorkflowSchema.safeParse({ ...workflow, 'run-name': runName }).success).toBe(false);
    }
  );
});

describe('WorkflowSchemaForAutocomplete', () => {
  it('should allow empty "with" block', () => {
    expect(
      WorkflowSchemaForAutocomplete.safeParse({
        name: 'test',
        steps: [
          {
            name: 'step1',
            type: 'console',
            with: {},
          },
        ],
      }).data
    ).toEqual({
      version: '1',
      name: 'test',
      enabled: true,
      triggers: [],
      steps: [
        {
          name: 'step1',
          type: 'console',
          with: {},
        },
      ],
    });
  });

  it('should allow steps with just type', () => {
    expect(
      WorkflowSchemaForAutocomplete.safeParse({
        steps: [
          {
            type: 'console',
          },
        ],
      }).data
    ).toEqual({
      version: '1',
      enabled: true,
      triggers: [],
      steps: [
        {
          name: '',
          type: 'console',
        },
      ],
    });
  });

  it('should allow triggers with just type', () => {
    expect(
      WorkflowSchemaForAutocomplete.safeParse({
        triggers: [
          {
            type: 'manual',
          },
        ],
      }).data
    ).toEqual({
      version: '1',
      enabled: true,
      triggers: [
        {
          type: 'manual',
        },
      ],
      steps: [],
    });
  });

  it('should catch null type for steps and triggers and return empty string for name and type', () => {
    expect(
      WorkflowSchemaForAutocomplete.safeParse({
        steps: [
          {
            type: null,
          },
        ],
      }).data
    ).toEqual({
      version: '1',
      enabled: true,
      triggers: [],
      steps: [
        {
          name: '',
          type: '',
        },
      ],
    });
    expect(
      WorkflowSchemaForAutocomplete.safeParse({
        triggers: [
          {
            type: null,
          },
        ],
      }).data
    ).toEqual({
      version: '1',
      enabled: true,
      triggers: [
        {
          type: '',
        },
      ],
      steps: [],
    });
  });

  it('should catch non-array steps and triggers and return empty array for steps and triggers', () => {
    expect(
      WorkflowSchemaForAutocomplete.safeParse({
        steps: 'console',
      }).data
    ).toEqual({
      version: '1',
      enabled: true,
      steps: [],
      triggers: [],
    });
  });
});

describe('WorkflowOutputStepSchema', () => {
  it('should validate a basic workflow.output step', () => {
    const result = WorkflowOutputStepSchema.safeParse({
      name: 'emit_output',
      type: 'workflow.output',
      with: {
        result: 'success',
        count: 42,
      },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        name: 'emit_output',
        type: 'workflow.output',
        status: 'completed', // default status
        with: {
          result: 'success',
          count: 42,
        },
      });
    }
  });

  it('should apply default status of "completed"', () => {
    const result = WorkflowOutputStepSchema.safeParse({
      name: 'emit_output',
      type: 'workflow.output',
      with: { data: 'test' },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.status).toBe('completed');
    }
  });

  it('should accept status: completed', () => {
    const result = WorkflowOutputStepSchema.safeParse({
      name: 'emit_output',
      type: 'workflow.output',
      status: 'completed',
      with: { data: 'test' },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.status).toBe('completed');
    }
  });

  it('should accept status: cancelled', () => {
    const result = WorkflowOutputStepSchema.safeParse({
      name: 'emit_output',
      type: 'workflow.output',
      status: 'cancelled',
      with: { data: 'test' },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.status).toBe('cancelled');
    }
  });

  it('should accept status: failed', () => {
    const result = WorkflowOutputStepSchema.safeParse({
      name: 'emit_output',
      type: 'workflow.output',
      status: 'failed',
      with: { error: 'Something went wrong' },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.status).toBe('failed');
    }
  });

  it('should reject invalid status values', () => {
    const result = WorkflowOutputStepSchema.safeParse({
      name: 'emit_output',
      type: 'workflow.output',
      status: 'pending', // invalid
      with: { data: 'test' },
    });

    expect(result.success).toBe(false);
  });

  it('should accept complex output values', () => {
    const result = WorkflowOutputStepSchema.safeParse({
      name: 'emit_output',
      type: 'workflow.output',
      with: {
        stringField: 'test',
        numberField: 123,
        booleanField: true,
        arrayField: [1, 2, 3],
        objectField: { nested: 'value' },
        expressionField: '{{ steps.previous.output }}',
      },
    });

    expect(result.success).toBe(true);
  });

  it('should support if conditions', () => {
    const result = WorkflowOutputStepSchema.safeParse({
      name: 'conditional_output',
      type: 'workflow.output',
      if: '{{ steps.check.output.shouldEmit }}',
      with: { result: 'success' },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.if).toBe('{{ steps.check.output.shouldEmit }}');
    }
  });

  it('should require name field', () => {
    const result = WorkflowOutputStepSchema.safeParse({
      type: 'workflow.output',
      with: { data: 'test' },
    });

    expect(result.success).toBe(false);
  });

  it('should require with field', () => {
    const result = WorkflowOutputStepSchema.safeParse({
      name: 'emit_output',
      type: 'workflow.output',
    });

    expect(result.success).toBe(false);
  });
});

describe('WorkflowFailStepSchema', () => {
  it('keeps the error type, which a parent reads as steps.<name>.error.type', () => {
    const step = WorkflowFailStepSchema.parse({
      name: 'fail',
      type: 'workflow.fail',
      with: { message: 'The process is no longer running', type: 'NonRetryableError' },
    });

    expect(step.with?.type).toBe('NonRetryableError');
  });
});

describe('WorkflowSchema with workflow.output', () => {
  it('should accept a workflow with workflow.output step', () => {
    const result = WorkflowSchema.safeParse({
      name: 'test-workflow',
      triggers: [{ type: 'manual' }],
      outputs: [
        { name: 'result', type: 'string', required: true },
        { name: 'count', type: 'number', required: true },
      ],
      steps: [
        {
          name: 'process',
          type: 'http',
          with: { url: 'https://api.example.com' },
        },
        {
          name: 'emit_result',
          type: 'workflow.output',
          status: 'completed',
          with: {
            result: '{{ steps.process.output.data }}',
            count: 42,
          },
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it('should accept workflow.output as the only step', () => {
    const result = WorkflowSchema.safeParse({
      name: 'test-workflow',
      triggers: [{ type: 'manual' }],
      outputs: [{ name: 'message', type: 'string' }],
      steps: [
        {
          name: 'emit_immediately',
          type: 'workflow.output',
          with: { message: 'Hello, World!' },
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it('should accept workflow with outputs but no workflow.output step', () => {
    const result = WorkflowSchema.safeParse({
      name: 'test-workflow',
      triggers: [{ type: 'manual' }],
      outputs: [{ name: 'result', type: 'string' }],
      steps: [
        {
          name: 'process',
          type: 'http',
          with: { url: 'https://api.example.com' },
        },
      ],
    });

    expect(result.success).toBe(true);
  });
});

describe('ConcurrencySettingsSchema', () => {
  describe('key', () => {
    it('should accept valid key string', () => {
      const result = ConcurrencySettingsSchema.safeParse({
        key: 'server-1',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.key).toBe('server-1');
      }
    });

    it('should accept template expression key', () => {
      const result = ConcurrencySettingsSchema.safeParse({
        key: '{{ event.host.name }}',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.key).toBe('{{ event.host.name }}');
      }
    });

    it('should accept empty key', () => {
      const result = ConcurrencySettingsSchema.safeParse({
        key: '',
      });
      expect(result.success).toBe(true);
    });

    it('should allow key to be optional', () => {
      const result = ConcurrencySettingsSchema.safeParse({});
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.key).toBeUndefined();
      }
    });
  });

  describe('strategy', () => {
    it('should accept valid strategy values', () => {
      const strategies = ['cancel-in-progress', 'drop', 'queue'] as const;
      strategies.forEach((strategy) => {
        const result = ConcurrencySettingsSchema.safeParse({
          strategy,
        });
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.data.strategy).toBe(strategy);
        }
      });
    });

    it('should reject invalid strategy values', () => {
      const result = ConcurrencySettingsSchema.safeParse({
        strategy: 'invalid-strategy',
      });
      expect(result.success).toBe(false);
    });

    it('should allow strategy to be omitted', () => {
      const result = ConcurrencySettingsSchema.safeParse({});
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.strategy).toBeUndefined();
      }
    });
  });

  describe('max', () => {
    it('should accept valid positive integer values', () => {
      const result = ConcurrencySettingsSchema.safeParse({
        max: 5,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.max).toBe(5);
      }
    });

    it('should accept minimum value of 1', () => {
      const result = ConcurrencySettingsSchema.safeParse({
        max: 1,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.max).toBe(1);
      }
    });

    it('should reject values less than 1', () => {
      const result = ConcurrencySettingsSchema.safeParse({
        max: 0,
      });
      expect(result.success).toBe(false);
    });

    it('should reject negative values', () => {
      const result = ConcurrencySettingsSchema.safeParse({
        max: -1,
      });
      expect(result.success).toBe(false);
    });

    it('should reject non-integer values', () => {
      const result = ConcurrencySettingsSchema.safeParse({
        max: 1.5,
      });
      expect(result.success).toBe(false);
    });

    it('should allow max to be omitted', () => {
      const result = ConcurrencySettingsSchema.safeParse({});
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.max).toBeUndefined();
      }
    });
  });

  describe('queue-size', () => {
    it('should accept optional queue-size when strategy is queue', () => {
      const result = ConcurrencySettingsSchema.safeParse({
        strategy: 'queue',
        'queue-size': 10,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data['queue-size']).toBe(10);
      }
    });

    it('should allow queue-size to be omitted', () => {
      const result = ConcurrencySettingsSchema.safeParse({ strategy: 'queue' });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data['queue-size']).toBeUndefined();
      }
    });

    it('should reject queue-size less than 1', () => {
      const result = ConcurrencySettingsSchema.safeParse({
        strategy: 'queue',
        'queue-size': 0,
      });
      expect(result.success).toBe(false);
    });
  });

  describe('queue-ttl', () => {
    it('should accept optional queue-ttl duration', () => {
      const result = ConcurrencySettingsSchema.safeParse({
        strategy: 'queue',
        'queue-ttl': '24h',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data['queue-ttl']).toBe('24h');
      }
    });

    it('should reject invalid queue-ttl format', () => {
      const result = ConcurrencySettingsSchema.safeParse({
        strategy: 'queue',
        'queue-ttl': 'not-a-duration',
      });
      expect(result.success).toBe(false);
    });
  });

  it('should export ConcurrencySettings type that matches schema inference', () => {
    // Verify the type can be used and matches the schema inference
    const testSettings: ConcurrencySettings = {
      key: '{{ event.host.name }}',
      strategy: 'drop',
      max: 3,
    };
    const result = ConcurrencySettingsSchema.safeParse(testSettings);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.key).toBe(testSettings.key);
      expect(result.data.strategy).toBe(testSettings.strategy);
      expect(result.data.max).toBe(testSettings.max);
    }
  });
});

describe('WorkflowSettingsSchema', () => {
  describe('timezone', () => {
    it('still accepts the deprecated setting so existing workflows keep parsing', () => {
      const result = WorkflowSettingsSchema.safeParse({ timezone: 'Europe/Rome' });
      expect(result.success).toBe(true);
    });

    it('lists exactly the settings flagged as deprecated in the JSON schema', () => {
      const { properties = {} } = z.toJSONSchema(WorkflowSettingsSchema, { io: 'input' });
      const flaggedKeys = Object.entries(properties)
        .filter(([, property]) => typeof property === 'object' && property.deprecated === true)
        .map(([key]) => key);

      expect(flaggedKeys).toContain('timezone');
      expect([...DEPRECATED_WORKFLOW_SETTINGS_KEYS].sort()).toEqual(flaggedKeys.sort());
    });
  });

  describe('concurrency', () => {
    it('should accept valid concurrency settings', () => {
      const result = WorkflowSettingsSchema.safeParse({
        concurrency: {
          key: '{{ event.host.name }}',
          strategy: 'cancel-in-progress',
          max: 3,
        },
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.concurrency?.key).toBe('{{ event.host.name }}');
        expect(result.data.concurrency?.strategy).toBe('cancel-in-progress');
        expect(result.data.concurrency?.max).toBe(3);
      }
    });

    it('should accept partial concurrency settings', () => {
      const result = WorkflowSettingsSchema.safeParse({
        concurrency: {
          key: 'server-1',
        },
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.concurrency?.key).toBe('server-1');
        expect(result.data.concurrency?.strategy).toBeUndefined();
        expect(result.data.concurrency?.max).toBeUndefined();
      }
    });

    it('should allow concurrency to be omitted', () => {
      const result = WorkflowSettingsSchema.safeParse({});
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.concurrency).toBeUndefined();
      }
    });

    it('should validate nested concurrency fields', () => {
      const result = WorkflowSettingsSchema.safeParse({
        concurrency: {
          strategy: 'invalid-strategy',
        },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('liquid', () => {
    const validLiquidSettings = {
      parseLimit: 200_000,
      renderLimit: 2_000,
      memoryLimit: 30_000_000,
    };

    it('should accept valid liquid limit settings', () => {
      const result = WorkflowSettingsSchema.safeParse({
        liquid: validLiquidSettings,
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.liquid).toEqual(validLiquidSettings);
      }
    });

    it.each([
      ['parseLimit below minimum', { ...validLiquidSettings, parseLimit: 0 }],
      ['parseLimit not integer', { ...validLiquidSettings, parseLimit: 1.5 }],
      [
        'parseLimit above maximum',
        { ...validLiquidSettings, parseLimit: LIQUID_PARSE_LIMIT_MAX + 1 },
      ],
      ['renderLimit below minimum', { ...validLiquidSettings, renderLimit: 0 }],
      ['renderLimit not integer', { ...validLiquidSettings, renderLimit: 1.5 }],
      [
        'renderLimit above maximum',
        { ...validLiquidSettings, renderLimit: LIQUID_RENDER_LIMIT_MAX + 1 },
      ],
      ['memoryLimit below minimum', { ...validLiquidSettings, memoryLimit: 0 }],
      ['memoryLimit not integer', { ...validLiquidSettings, memoryLimit: 1.5 }],
      [
        'memoryLimit above maximum',
        { ...validLiquidSettings, memoryLimit: LIQUID_MEMORY_LIMIT_MAX + 1 },
      ],
    ])('should reject liquid settings with %s', (_, liquid) => {
      const result = WorkflowSettingsSchema.safeParse({
        liquid,
      });

      expect(result.success).toBe(false);
    });
  });

  describe('CollisionStrategySchema', () => {
    it('should accept all valid strategy values', () => {
      expect(CollisionStrategySchema.safeParse('cancel-in-progress').success).toBe(true);
      expect(CollisionStrategySchema.safeParse('drop').success).toBe(true);
      expect(CollisionStrategySchema.safeParse('queue').success).toBe(true);
    });

    it('should reject invalid strategy values', () => {
      expect(CollisionStrategySchema.safeParse('invalid').success).toBe(false);
      expect(CollisionStrategySchema.safeParse('').success).toBe(false);
      expect(CollisionStrategySchema.safeParse(null).success).toBe(false);
    });

    it('should export CollisionStrategy type that matches valid values', () => {
      // Verify the type can be used and matches the schema values
      const validStrategies: CollisionStrategy[] = ['cancel-in-progress', 'drop', 'queue'];
      validStrategies.forEach((strategy) => {
        const result = CollisionStrategySchema.safeParse(strategy);
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.data).toBe(strategy);
        }
      });
    });
  });
});

describe('JsonModelSchema', () => {
  it('should validate a simple JSON Schema inputs object', () => {
    const inputs = {
      properties: {
        username: {
          type: 'string',
          description: "User's username",
        },
        age: {
          type: 'number',
          description: "User's age",
          default: 18,
        },
      },
      required: ['username'],
      additionalProperties: false,
    };
    const result = JsonModelSchema.safeParse(inputs);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.properties?.username).toEqual({
        type: 'string',
        description: "User's username",
      });
      expect(result.data.required).toEqual(['username']);
    }
  });

  it('should accept additionalProperties as a value schema (typed map)', () => {
    const inputs = {
      properties: {
        rules: {
          type: 'object',
          additionalProperties: {
            type: 'object',
            properties: { name: { type: 'string' } },
            required: ['name'],
            additionalProperties: false,
          },
        },
      },
    };
    const result = JsonModelSchema.safeParse(inputs);
    expect(result.success).toBe(true);
  });

  it('keeps a map-only inputs schema on the manual trigger', () => {
    const inputs = {
      type: 'object' as const,
      additionalProperties: { type: 'string' as const },
    };
    const result = WorkflowSchema.safeParse({
      name: 'test-workflow',
      triggers: [{ type: 'manual', inputs }],
      steps: [
        {
          name: 'process',
          type: 'http',
          with: { url: 'https://api.example.com' },
        },
      ],
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.triggers[0]).toEqual(expect.objectContaining({ inputs }));
    }
  });

  it('should validate a nested JSON Schema inputs object', () => {
    const inputs = {
      properties: {
        customer: {
          type: 'object',
          description: 'Customer information',
          properties: {
            name: { type: 'string' },
            email: { type: 'string', format: 'email' },
            address: {
              type: 'object',
              properties: {
                street: { type: 'string' },
                city: { type: 'string' },
                zipCode: { type: 'string', pattern: '^\\d{5}(-\\d{4})?$' },
              },
              required: ['street', 'city'],
              additionalProperties: false,
            },
          },
          required: ['name', 'email'],
          additionalProperties: false,
        },
      },
      required: ['customer'],
      additionalProperties: false,
    };
    const result = JsonModelSchema.safeParse(inputs);
    expect(result.success).toBe(true);
  });

  it('should reject invalid JSON Schema in properties', () => {
    const inputs = {
      properties: {
        invalid: {
          type: 'invalid-type',
        },
      },
    };
    const result = JsonModelSchema.safeParse(inputs);
    expect(result.success).toBe(false);
  });

  it('should reject if required field does not exist in properties', () => {
    const inputs = {
      properties: {
        username: { type: 'string' },
      },
      required: ['username', 'nonexistent'],
    };
    const result = JsonModelSchema.safeParse(inputs);
    expect(result.success).toBe(false);
  });

  it('should accept a property with only additionalProperties and no type', () => {
    const inputs = {
      properties: {
        tags: {
          additionalProperties: { type: 'string' },
        },
      },
    };
    const result = JsonModelSchema.safeParse(inputs);
    expect(result.success).toBe(true);
  });

  it('should accept new JSON Schema object format for inputs', () => {
    const workflow = {
      version: '1',
      name: 'test',
      triggers: [
        {
          type: 'manual',
          inputs: {
            properties: {
              username: {
                type: 'string',
                description: "User's username",
              },
              age: {
                type: 'number',
                description: "User's age",
                default: 18,
              },
            },
            required: ['username'],
            additionalProperties: false,
          },
        },
      ],
      steps: [{ name: 'step1', type: 'console' }],
    };
    const result = WorkflowSchema.safeParse(workflow);
    expect(result.success).toBe(true);
    if (result.success) {
      const manualTrigger = result.data.triggers?.find((trigger) => isManualTrigger(trigger));
      if (!manualTrigger) {
        fail('Manual trigger should be defined');
      }
      const inputs = manualTrigger.inputs;
      const jsonSchemaInputs = JsonModelSchema.parse(inputs);
      expect(jsonSchemaInputs?.properties?.username).toEqual({
        type: 'string',
        description: "User's username",
      });
      expect(jsonSchemaInputs?.required).toEqual(['username']);
    }
  });

  it('should accept nested object example from requirements', () => {
    const workflow = {
      version: '1',
      name: 'test',
      triggers: [{ type: 'manual' }],
      steps: [{ name: 'step1', type: 'console' }],
      inputs: {
        properties: {
          customer: {
            type: 'object',
            description: 'Customer information',
            properties: {
              name: { type: 'string' },
              email: { type: 'string', format: 'email' },
              address: {
                type: 'object',
                properties: {
                  street: { type: 'string' },
                  city: { type: 'string' },
                  zipCode: { type: 'string', pattern: '^\\d{5}(-\\d{4})?$' },
                },
                required: ['street', 'city'],
                additionalProperties: false,
              },
            },
            required: ['name', 'email'],
            additionalProperties: false,
          },
        },
        required: ['customer'],
        additionalProperties: false,
      },
    };
    const result = WorkflowSchema.safeParse(workflow);
    expect(result.success).toBe(true);
  });

  it('should accept JSON Schema inputs in WorkflowSchemaForAutocomplete (new format)', () => {
    const workflow = {
      name: 'New workflow',
      enabled: false,
      triggers: [
        {
          type: 'manual',
          inputs: {
            properties: {
              fields: {
                type: 'object',
                properties: {
                  email: { type: 'string' },
                  name: { type: 'string' },
                },
                required: ['email', 'name'],
              },
            },
            required: ['fields'],
            additionalProperties: false,
          },
        },
      ],
      steps: [
        {
          name: 'first-step',
          type: 'console',
          with: {
            message: '{{ inputs }}',
          },
        },
      ],
    };
    const result = WorkflowSchemaForAutocomplete.safeParse(workflow);
    expect(result.success).toBe(true);
    if (result.success) {
      const manualTrigger = result.data.triggers?.find((trigger) => isManualTrigger(trigger));
      if (!manualTrigger) {
        fail('Manual trigger should be defined');
      }
      const inputs = manualTrigger.inputs;
      const jsonSchemaInputs = JsonModelSchema.parse(inputs);
      expect(jsonSchemaInputs?.properties?.fields).toBeDefined();
      expect(jsonSchemaInputs?.required).toEqual(['fields']);
    }
  });

  it('should accept legacy array format in WorkflowSchemaForAutocomplete (backward compatibility)', () => {
    const workflow = {
      name: 'Legacy workflow',
      triggers: [
        {
          type: 'manual',
          inputs: [
            {
              name: 'username',
              type: 'string',
              required: true,
            },
          ],
        },
      ],
      steps: [{ name: 'step1', type: 'console' }],
    };
    const result = WorkflowSchemaForAutocomplete.safeParse(workflow);
    expect(result.success).toBe(true);
  });
});

describe('BaseEventSchema', () => {
  it('should have only spaceId (no timestamp)', () => {
    const shape = BaseEventSchema.shape;
    expect(Object.keys(shape)).toEqual(['spaceId']);
    expect(shape).not.toHaveProperty('timestamp');
  });

  it('should accept valid event with spaceId', () => {
    const result = BaseEventSchema.safeParse({ spaceId: 'default' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ spaceId: 'default' });
    }
  });

  it('should reject event without spaceId', () => {
    const result = BaseEventSchema.safeParse({});
    expect(result.success).toBe(false);
  });
});

describe('EventTimestampSchema', () => {
  it('should have timestamp field', () => {
    const shape = EventTimestampSchema.shape;
    expect(Object.keys(shape)).toEqual(['timestamp']);
    expect(shape.timestamp).toBeDefined();
  });

  it('should accept valid ISO 8601 timestamp string', () => {
    const result = EventTimestampSchema.safeParse({
      timestamp: '2025-01-01T00:00:00.000Z',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.timestamp).toBe('2025-01-01T00:00:00.000Z');
    }
  });

  it('should reject missing timestamp', () => {
    const result = EventTimestampSchema.safeParse({});
    expect(result.success).toBe(false);
  });
});

describe('ParallelStepSchema', () => {
  const baseParallel = {
    name: 'fan-out',
    type: 'parallel',
    foreach: '{{ steps.list.output }}',
    steps: [{ name: 'inner', type: 'console', with: { message: 'hi' } }],
  };

  it('accepts a dynamic parallel step with a foreach and single branch step', () => {
    expect(ParallelStepSchema.safeParse(baseParallel).success).toBe(true);
  });

  it('accepts a bare-number concurrency shorthand within the ceiling', () => {
    const result = ParallelStepSchema.safeParse({ ...baseParallel, concurrency: 3 });
    expect(result.success).toBe(true);
  });

  it('accepts a concurrency object with max and count-waiting', () => {
    const result = ParallelStepSchema.safeParse({
      ...baseParallel,
      concurrency: { max: 4, 'count-waiting': false },
    });
    expect(result.success).toBe(true);
  });

  it('rejects a bare-number concurrency above the ceiling', () => {
    const result = ParallelStepSchema.safeParse({
      ...baseParallel,
      concurrency: DEFAULT_PARALLEL_MAX_CONCURRENCY + 1,
    });
    expect(result.success).toBe(false);
  });

  it('rejects a concurrency.max above the ceiling', () => {
    const result = ParallelStepSchema.safeParse({
      ...baseParallel,
      concurrency: { max: DEFAULT_PARALLEL_MAX_CONCURRENCY + 1 },
    });
    expect(result.success).toBe(false);
  });

  it('rejects an empty branch body', () => {
    const result = ParallelStepSchema.safeParse({ ...baseParallel, steps: [] });
    expect(result.success).toBe(false);
  });

  it('accepts fail-fast and settled modes and rejects others', () => {
    expect(ParallelStepSchema.safeParse({ ...baseParallel, mode: 'fail-fast' }).success).toBe(true);
    expect(ParallelStepSchema.safeParse({ ...baseParallel, mode: 'settled' }).success).toBe(true);
    expect(ParallelStepSchema.safeParse({ ...baseParallel, mode: 'whatever' }).success).toBe(false);
  });

  it('accepts overall and per-branch timeouts in duration format', () => {
    const result = ParallelStepSchema.safeParse({
      ...baseParallel,
      timeout: '5m',
      'branch-timeout': '30s',
    });
    expect(result.success).toBe(true);
  });

  it('rejects an invalid branch-timeout duration', () => {
    const result = ParallelStepSchema.safeParse({ ...baseParallel, 'branch-timeout': 'soon' });
    expect(result.success).toBe(false);
  });

  const staticParallel = {
    name: 'fan-out',
    type: 'parallel',
    branches: [
      { name: 'a', steps: [{ name: 'sa', type: 'console', with: { message: 'a' } }] },
      { name: 'b', steps: [{ name: 'sb', type: 'console', with: { message: 'b' } }] },
    ],
  };

  it('accepts a static parallel step with named branches', () => {
    expect(ParallelStepSchema.safeParse(staticParallel).success).toBe(true);
  });

  it('rejects a static branch with an empty body', () => {
    const result = ParallelStepSchema.safeParse({
      ...staticParallel,
      branches: [
        { name: 'a', steps: [] },
        { name: 'b', steps: [{ name: 'sb', type: 'console', with: { message: 'b' } }] },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('rejects a static parallel with a single branch (requires >= 2)', () => {
    const result = ParallelStepSchema.safeParse({
      name: 'fan-out',
      type: 'parallel',
      branches: [{ name: 'only', steps: [{ name: 's', type: 'console', with: { message: 'x' } }] }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects duplicate static branch names (name doubles as the aggregate key)', () => {
    const result = ParallelStepSchema.safeParse({
      ...staticParallel,
      branches: [
        { name: 'dup', steps: [{ name: 's1', type: 'console', with: { message: '1' } }] },
        { name: 'dup', steps: [{ name: 's2', type: 'console', with: { message: '2' } }] },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('accepts distinct static branch names', () => {
    expect(ParallelStepSchema.safeParse(staticParallel).success).toBe(true);
  });

  // Returns true when the parse failed specifically on the mode refinement,
  // so we don't accidentally accept a rejection that fired for another reason.
  const failedWithModeMessage = (value: unknown): boolean => {
    const result = ParallelStepSchema.safeParse(value);
    return (
      !result.success &&
      result.error.issues.some((issue) => issue.message === PARALLEL_MODE_REFINEMENT_MESSAGE)
    );
  };

  it('rejects mixing foreach and branches (with steps) via the mode refinement', () => {
    expect(
      failedWithModeMessage({
        name: 'fan-out',
        type: 'parallel',
        foreach: '{{ steps.list.output }}',
        steps: [{ name: 'inner', type: 'console', with: { message: 'hi' } }],
        branches: staticParallel.branches,
      })
    ).toBe(true);
  });

  it('rejects mixing foreach and branches even when no top-level steps are given', () => {
    expect(
      failedWithModeMessage({
        name: 'fan-out',
        type: 'parallel',
        foreach: '{{ steps.list.output }}',
        branches: staticParallel.branches,
      })
    ).toBe(true);
  });

  it('rejects mixing foreach (with empty steps) and branches', () => {
    expect(
      failedWithModeMessage({
        name: 'fan-out',
        type: 'parallel',
        foreach: '{{ steps.list.output }}',
        steps: [],
        branches: staticParallel.branches,
      })
    ).toBe(true);
  });

  it('rejects a step with neither foreach nor branches via the mode refinement', () => {
    expect(failedWithModeMessage({ name: 'fan-out', type: 'parallel' })).toBe(true);
  });

  it('rejects foreach without steps via the mode refinement', () => {
    expect(
      failedWithModeMessage({
        name: 'fan-out',
        type: 'parallel',
        foreach: '{{ steps.list.output }}',
      })
    ).toBe(true);
  });

  it('rejects top-level steps alongside branches (static mode must omit steps)', () => {
    expect(
      failedWithModeMessage({
        ...staticParallel,
        steps: [{ name: 'inner', type: 'console', with: { message: 'hi' } }],
      })
    ).toBe(true);
  });

  it('reports duplicate static branch names via the branch-names refinement', () => {
    const result = ParallelStepSchema.safeParse({
      name: 'fan-out',
      type: 'parallel',
      branches: [
        { name: 'dup', steps: [{ name: 'a', type: 'console', with: { message: 'x' } }] },
        { name: 'dup', steps: [{ name: 'b', type: 'console', with: { message: 'y' } }] },
      ],
    });
    expect(result.success).toBe(false);
    expect(
      !result.success &&
        result.error.issues.some((issue) => issue.message === PARALLEL_BRANCH_NAMES_UNIQUE_MESSAGE)
    ).toBe(true);
  });
});

describe('`if` condition on step schemas', () => {
  // `if` comes from `BaseStepSchema`, but a schema can drop it by overriding the key.
  const cases = [
    {
      name: 'wait',
      schema: WaitStepSchema,
      step: { name: 's', type: 'wait', with: { duration: '5s' } },
    },
    {
      name: 'waitForInput',
      schema: WaitForInputStepSchema,
      step: { name: 's', type: 'waitForInput', with: { message: 'input?' } },
    },
    {
      name: 'waitForApproval',
      schema: WaitForApprovalStepSchema,
      step: { name: 's', type: 'waitForApproval', with: { message: 'approve?' } },
    },
    {
      name: 'data.set',
      schema: DataSetStepSchema,
      step: { name: 's', type: 'data.set', with: { key: 'value' } },
    },
    {
      name: 'elasticsearch.*',
      schema: ElasticsearchStepSchema,
      step: { name: 's', type: 'elasticsearch.search', with: { index: 'x' } },
    },
    {
      name: 'kibana.*',
      schema: KibanaStepSchema,
      step: {
        name: 's',
        type: 'kibana.request',
        with: { request: { method: 'GET', path: '/api/status' } },
      },
    },
    {
      name: 'parallel',
      // The refined export, not the object schema, so this matches what callers use.
      schema: ParallelStepSchema,
      step: {
        name: 's',
        type: 'parallel',
        foreach: '{{ items }}',
        steps: [{ name: 'inner', type: 'console', with: { message: 'hi' } }],
      },
    },
    {
      name: 'workflow.execute',
      schema: WorkflowExecuteStepSchema,
      step: { name: 's', type: 'workflow.execute', with: { 'workflow-id': 'child' } },
    },
    {
      name: 'workflow.executeAsync',
      schema: WorkflowExecuteAsyncStepSchema,
      step: { name: 's', type: 'workflow.executeAsync', with: { 'workflow-id': 'child' } },
    },
  ];

  it.each(cases)('accepts an `if` condition on the $name step', ({ schema, step }) => {
    expect(getShape(schema)).toHaveProperty('if');
    expect(schema.parse({ ...step, if: '{{ inputs.enabled }}' }).if).toBe('{{ inputs.enabled }}');
  });

  it('rejects a step-level `if` on the `if` step, which gates on `condition`', () => {
    const ifStep = {
      name: 's',
      type: 'if',
      condition: 'inputs.enabled : true',
      steps: [{ name: 'inner', type: 'console', with: { message: 'hi' } }],
    };

    expect(IfStepSchema.safeParse(ifStep).success).toBe(true);

    const result = IfStepSchema.safeParse({ ...ifStep, if: '{{ inputs.enabled }}' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(['if']);
  });

  it("bounds the condition length on both `if` and the `if` step's `condition`", () => {
    const atLimit = 'a'.repeat(IF_CONDITION_MAX_LENGTH);
    const overLimit = 'a'.repeat(IF_CONDITION_MAX_LENGTH + 1);
    const waitStep = { name: 's', type: 'wait', with: { duration: '5s' } };
    const ifStep = {
      name: 's',
      type: 'if',
      steps: [{ name: 'inner', type: 'console', with: { message: 'hi' } }],
    };

    expect(WaitStepSchema.safeParse({ ...waitStep, if: atLimit }).success).toBe(true);
    expect(WaitStepSchema.safeParse({ ...waitStep, if: overLimit }).success).toBe(false);

    expect(IfStepSchema.safeParse({ ...ifStep, condition: atLimit }).success).toBe(true);
    expect(IfStepSchema.safeParse({ ...ifStep, condition: overLimit }).success).toBe(false);
  });
});

describe('SectionStepSchema', () => {
  const inner = { name: 'inner', type: 'console', with: { message: 'hi' } };
  const section = { name: 'ingest', type: 'section', steps: [inner] };

  it('accepts a section with steps, a title and a description', () => {
    const result = SectionStepSchema.safeParse({
      ...section,
      title: 'Ingest alerts',
      description: 'Pull and normalise alerts',
    });
    expect(result.success).toBe(true);
  });

  it('accepts an empty section, with `steps: []` or without `steps`', () => {
    expect(SectionStepSchema.safeParse({ ...section, steps: [] }).success).toBe(true);
    expect(SectionStepSchema.safeParse({ name: 'ingest', type: 'section' }).success).toBe(true);
  });

  it.each(['if', 'on-failure', 'timeout', 'foreach', 'max-step-size'])(
    'rejects `%s` on a section, because a section has no execution semantics',
    (key) => {
      const value = key === 'on-failure' ? { retry: { 'max-attempts': 2 } } : 'x';
      const result = SectionStepSchema.safeParse({ ...section, [key]: value });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0].path).toEqual([key]);
    }
  );

  it('bounds `title` and `description`', () => {
    const atLimit = (max: number) => 'a'.repeat(max);
    const overLimit = (max: number) => 'a'.repeat(max + 1);

    expect(
      SectionStepSchema.safeParse({ ...section, title: atLimit(SECTION_TITLE_MAX_LENGTH) }).success
    ).toBe(true);
    expect(
      SectionStepSchema.safeParse({ ...section, title: overLimit(SECTION_TITLE_MAX_LENGTH) })
        .success
    ).toBe(false);
    expect(
      SectionStepSchema.safeParse({
        ...section,
        description: atLimit(SECTION_DESCRIPTION_MAX_LENGTH),
      }).success
    ).toBe(true);
    expect(
      SectionStepSchema.safeParse({
        ...section,
        description: overLimit(SECTION_DESCRIPTION_MAX_LENGTH),
      }).success
    ).toBe(false);
  });

  it('is a built-in step type', () => {
    expect(BuiltInStepTypes).toContain('section');
  });

  it('parses nested steps through the supplied step schema', () => {
    const stepSchema = z.object({ name: z.string(), type: z.literal('console') });
    const schema = getSectionStepSchema(stepSchema);

    expect(schema.safeParse({ ...section, steps: [{ name: 'a', type: 'console' }] }).success).toBe(
      true
    );
    expect(schema.safeParse({ ...section, steps: [{ name: 'a', type: 'nope' }] }).success).toBe(
      false
    );
  });

  it('loose mode only requires `type`', () => {
    const schema = getSectionStepSchema(z.object({ name: z.string() }), true);
    expect(schema.safeParse({ type: 'section' }).success).toBe(true);
  });

  it('is accepted as a workflow step, at any position and with empty bodies', () => {
    const workflow = {
      name: 'wf',
      triggers: [{ type: 'manual' }],
      steps: [
        { ...section, title: 'Ingest' },
        { name: 'triage', type: 'section', steps: [] },
        inner,
      ],
    };
    expect(WorkflowSchema.safeParse(workflow).success).toBe(true);
  });
});

describe('HITL external channel schemas', () => {
  const channels = {
    slack: { 'connector-id': 'slack-1', message: 'webhook note' },
    slack_api: {
      'connector-id': 'slack-api-1',
      channels: ['#alerts'],
      message: 'api note',
    },
    email: {
      'connector-id': 'email-1',
      to: ['analyst@example.com'],
      message: 'Open {{context.hitl.externalFormLink}}',
    },
    slack2: {
      'connector-id': 'slack2-1',
      channels: ['C0123'],
      message: 'slack2 note',
    },
    teams: {
      'connector-id': 'teams-1',
      'team-id': 'team-1',
      'channel-id': 'channel-1',
      message: 'teams note',
    },
    servicenow: {
      'connector-id': 'snow-1',
      table: 'incident',
      'sys-id': 'abc123',
      message: 'snow note',
    },
    http: {
      url: 'https://hooks.example/hitl',
      body: '{{context.hitl.externalFormLink}}',
    },
  };

  const channelPropertyNames = (schema: z.ZodType): Record<string, string[]> => {
    const json = z.toJSONSchema(schema, { target: 'draft-07', unrepresentable: 'any' }) as {
      properties?: Record<string, { properties?: Record<string, unknown> }>;
    };
    return Object.fromEntries(
      Object.entries(json.properties ?? {}).map(([channel, channelSchema]) => [
        channel,
        Object.keys(channelSchema.properties ?? {}),
      ])
    );
  };

  describe('waitForInput ui hints', () => {
    const withUi = (ui: unknown) =>
      WaitForInputStepSchema.safeParse({
        name: 's',
        type: 'waitForInput',
        with: { schema: { properties: { notes: { type: 'string' } } }, ui },
      });

    it('keeps the layout hints next to the schema', () => {
      const ui = {
        'ui:order': ['notes'],
        notes: { 'ui:widget': 'textarea', 'ui:help': 'Add context' },
        'ui:submitButtonOptions': { submitText: 'Send' },
      };

      const result = withUi(ui);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.with?.ui).toEqual(ui);
      }
    });

    it('rejects a widget the form does not ship', () => {
      expect(withUi({ notes: { 'ui:widget': 'colorPicker' } }).success).toBe(false);
    });

    it('rejects a hint the form does not accept', () => {
      expect(withUi({ notes: { 'ui:field': 'CustomField' } }).success).toBe(false);
    });
  });

  it('keeps an optional channel message on waitForInput', () => {
    const result = WaitForInputStepSchema.safeParse({
      name: 's',
      type: 'waitForInput',
      with: { channels },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.with?.channels).toEqual(channels);
    }
    expect(channelPropertyNames(WaitForInputChannelsSchema.unwrap())).toEqual({
      slack: ['connector-id', 'message'],
      slack_api: ['connector-id', 'channels', 'message'],
      email: ['connector-id', 'to', 'cc', 'bcc', 'subject', 'message'],
      slack2: ['connector-id', 'channels', 'interactive', 'message'],
      teams: ['connector-id', 'team-id', 'channel-id', 'message'],
      servicenow: ['connector-id', 'table', 'sys-id', 'message'],
      http: ['connector-id', 'url', 'path', 'method', 'headers', 'body'],
    });
  });

  it('accepts a legacy approval channel message without offering it for autocomplete', () => {
    const result = WaitForApprovalStepSchema.safeParse({
      name: 's',
      type: 'waitForApproval',
      with: { channels },
    });

    expect(result.success).toBe(true);
    expect(channelPropertyNames(WaitForApprovalChannelsSchema.unwrap())).toEqual({
      slack: ['connector-id'],
      slack_api: ['connector-id', 'channels'],
      email: ['connector-id', 'to', 'cc', 'bcc', 'subject'],
      slack2: ['connector-id', 'channels', 'interactive'],
      teams: ['connector-id', 'team-id', 'channel-id'],
      servicenow: ['connector-id', 'table', 'sys-id'],
      http: ['connector-id', 'url', 'path', 'method', 'headers', 'body'],
    });
  });

  it('rejects unknown keys on the HTTP approval channel', () => {
    const result = WaitForApprovalStepSchema.safeParse({
      name: 's',
      type: 'waitForApproval',
      with: {
        channels: {
          http: { url: 'https://hooks.example/hitl', body: 'ping', mthod: 'POST' },
        },
      },
    });

    expect(result.success).toBe(false);
  });

  it('accepts a saved HTTP connector with a path and no body', () => {
    const result = WaitForInputStepSchema.safeParse({
      name: 's',
      type: 'waitForInput',
      with: {
        channels: {
          http: {
            'connector-id': 'http-1',
            path: '/hitl?form={{context.hitl.externalFormLink}}',
            method: 'GET',
          },
        },
      },
    });

    expect(result.success).toBe(true);
  });

  it('exposes connector-id or url as anyOf without splitting the HTTP channel properties', () => {
    const json = z.toJSONSchema(WaitForInputChannelsSchema.unwrap(), {
      target: 'draft-07',
      unrepresentable: 'any',
    }) as {
      properties?: {
        http?: { anyOf?: Array<{ required?: string[] }>; properties?: Record<string, unknown> };
      };
    };

    expect(json.properties?.http?.anyOf).toEqual([
      { required: ['connector-id'] },
      { required: ['url'] },
    ]);
    expect(Object.keys(json.properties?.http?.properties ?? {})).toEqual([
      'connector-id',
      'url',
      'path',
      'method',
      'headers',
      'body',
    ]);
  });

  it('rejects an HTTP channel with neither connector-id nor url', () => {
    const result = WaitForApprovalStepSchema.safeParse({
      name: 's',
      type: 'waitForApproval',
      with: {
        channels: {
          http: { path: '/hitl', method: 'GET' },
        },
      },
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.message)).toContain(
        HITL_HTTP_DESTINATION_ERROR
      );
    }
  });
});

describe('`on-failure` on step schemas', () => {
  const onFailure = {
    retry: { 'max-attempts': 2, delay: '1s' },
    continue: true,
    fallback: [{ name: 'handle', type: 'console' }],
  };
  const cases = [
    {
      name: 'waitForInput',
      schema: WaitForInputStepSchema,
      step: { name: 's', type: 'waitForInput', with: { message: 'input?' } },
    },
    {
      name: 'waitForApproval',
      schema: WaitForApprovalStepSchema,
      step: { name: 's', type: 'waitForApproval', with: { message: 'approve?' } },
    },
    {
      name: 'workflow.execute',
      schema: WorkflowExecuteStepSchema,
      step: { name: 's', type: 'workflow.execute', with: { 'workflow-id': 'child' } },
    },
    {
      name: 'workflow.executeAsync',
      schema: WorkflowExecuteAsyncStepSchema,
      step: { name: 's', type: 'workflow.executeAsync', with: { 'workflow-id': 'child' } },
    },
  ];

  it.each(cases)('keeps `on-failure` on the $name step', ({ schema, step }) => {
    expect(getShape(schema)).toHaveProperty('on-failure');
    expect(schema.parse({ ...step, 'on-failure': onFailure })['on-failure']).toEqual(onFailure);
  });
});

describe('DurationSchema', () => {
  it.each(['1ms', '30s', '5m', '2h', '1d', '1w', '1h30m', '1w2d3h4m5s6ms', '1h500ms'])(
    'accepts %s',
    (duration) => {
      expect(DurationSchema.safeParse(duration).success).toBe(true);
    }
  );

  it.each(['', 'soon', '1m1h', '5h 30m', '1.5s'])('rejects %s', (duration) => {
    expect(DurationSchema.safeParse(duration).success).toBe(false);
  });

  it('rejects a duration longer than MAX_DURATION_LENGTH', () => {
    const atLimit = `${'1'.repeat(MAX_DURATION_LENGTH - 1)}s`;
    const overLimit = `${'1'.repeat(MAX_DURATION_LENGTH)}s`;
    expect(DurationSchema.safeParse(atLimit).success).toBe(true);
    expect(DurationSchema.safeParse(overLimit).success).toBe(false);
  });
});

describe('dynamic timeout schema', () => {
  const approval = { name: 's', type: 'waitForApproval' as const };
  const input = { name: 's', type: 'waitForInput' as const };
  const templated = "{{ inputs.expiresIn | default: '72h' }}";

  it('accepts a duration or a Liquid template on waitForApproval and waitForInput', () => {
    expect(WaitForApprovalStepSchema.safeParse({ ...approval, timeout: '72h' }).success).toBe(true);
    expect(WaitForApprovalStepSchema.safeParse({ ...approval, timeout: templated }).success).toBe(
      true
    );
    expect(WaitForInputStepSchema.safeParse({ ...input, timeout: '30s' }).success).toBe(true);
    expect(WaitForInputStepSchema.safeParse({ ...input, timeout: templated }).success).toBe(true);
    expect(WaitForApprovalStepSchema.safeParse({ ...approval, timeout: '1h30m' }).success).toBe(
      true
    );
  });

  it('rejects a non-duration, non-template timeout on HITL steps', () => {
    expect(WaitForApprovalStepSchema.safeParse({ ...approval, timeout: 'soon' }).success).toBe(
      false
    );
    expect(WaitForInputStepSchema.safeParse({ ...input, timeout: '{{ unterminated' }).success).toBe(
      false
    );
  });

  it('rejects a Liquid timeout longer than DYNAMIC_TIMEOUT_TEMPLATE_MAX_LENGTH', () => {
    const atLimit = `{{${'x'.repeat(DYNAMIC_TIMEOUT_TEMPLATE_MAX_LENGTH - 4)}}}`;
    const overLimit = `{{${'x'.repeat(DYNAMIC_TIMEOUT_TEMPLATE_MAX_LENGTH - 3)}}}`;
    expect(atLimit).toHaveLength(DYNAMIC_TIMEOUT_TEMPLATE_MAX_LENGTH);
    expect(overLimit).toHaveLength(DYNAMIC_TIMEOUT_TEMPLATE_MAX_LENGTH + 1);
    expect(WaitForApprovalStepSchema.safeParse({ ...approval, timeout: atLimit }).success).toBe(
      true
    );
    expect(WaitForApprovalStepSchema.safeParse({ ...approval, timeout: overLimit }).success).toBe(
      false
    );
    expect(WaitForInputStepSchema.safeParse({ ...input, timeout: overLimit }).success).toBe(false);
  });

  it('accepts a duration or a Liquid template as a connector/action step timeout', () => {
    const step = { name: 's', type: 'slack' };
    expect(BaseConnectorStepSchema.safeParse({ ...step, timeout: '5m' }).success).toBe(true);
    expect(BaseConnectorStepSchema.safeParse({ ...step, timeout: templated }).success).toBe(true);
    expect(BaseConnectorStepSchema.safeParse({ ...step, timeout: 'soon' }).success).toBe(false);
  });

  it('does not accept templates on flow-control TimeoutPropSchema', () => {
    expect(TimeoutPropSchema.safeParse({ timeout: templated }).success).toBe(false);
    expect(TimeoutPropSchema.safeParse({ timeout: '5m' }).success).toBe(true);
    expect(TimeoutPropSchema.safeParse({ timeout: '1h30m' }).success).toBe(true);
  });

  it('accepts a duration or a Liquid template on the wait step duration', () => {
    const wait = { name: 's', type: 'wait' as const };
    expect(WaitStepSchema.safeParse({ ...wait, with: { duration: '5s' } }).success).toBe(true);
    expect(WaitStepSchema.safeParse({ ...wait, with: { duration: '1h30m' } }).success).toBe(true);
    expect(WaitStepSchema.safeParse({ ...wait, with: { duration: templated } }).success).toBe(true);
  });

  it('rejects a non-duration, non-template wait step duration', () => {
    const wait = { name: 's', type: 'wait' as const };
    expect(WaitStepSchema.safeParse({ ...wait, with: { duration: 'soon' } }).success).toBe(false);
    expect(WaitStepSchema.safeParse({ ...wait, with: { duration: '{{ open' } }).success).toBe(
      false
    );
    expect(WaitStepSchema.safeParse({ ...wait, with: {} }).success).toBe(false);
  });

  it('emits duration and Liquid patterns in JSON Schema for Monaco', () => {
    const jsonSchema = z.toJSONSchema(DynamicTimeoutSchema, {
      target: 'draft-7',
      unrepresentable: 'any',
    });
    const encoded = JSON.stringify(jsonSchema);
    expect(encoded).toMatch(/"anyOf"|"oneOf"/);
    expect(encoded).toContain('\\d+w');
    expect(encoded).toContain('{{');
  });
});

describe('workflow child identity allowlist', () => {
  it.each([
    [WorkflowExecuteStepSchema, 'allowed-workflow-ids'],
    [WorkflowExecuteStepSchema, 'allowed-workflow-tags'],
    [WorkflowExecuteAsyncStepSchema, 'allowed-workflow-ids'],
    [WorkflowExecuteAsyncStepSchema, 'allowed-workflow-tags'],
  ] as const)('requires bounded literal entries: %p %s', (schema, field) => {
    const step = {
      name: 'child',
      type: schema.shape.type.value,
      with: {
        'workflow-id': '{{ variables.action_workflow_id }}',
        'run-as-mode': 'inherit',
        [field]: ['approved-child'],
      },
    };
    expect(schema.safeParse(step).success).toBe(true);
    for (const allowedIds of [
      [],
      [''],
      ['a'.repeat(1025)],
      Array.from({ length: 101 }, (_, index) => `child-${index}`),
      ['{{ variables.child }}'],
      ['${{ variables.child }}'],
      ['{% if true %}child{% endif %}'],
      ['child\n{{ variables.suffix }}'],
    ]) {
      expect(
        schema.safeParse({ ...step, with: { ...step.with, [field]: allowedIds } }).success
      ).toBe(false);
    }
  });
});

describe('WorkflowAwaitExecutionsStepSchema', () => {
  const baseStep = { name: 'join', type: 'workflow.awaitExecutions' };

  it.each([
    ['a single ID', { 'execution-ids': '{{ steps.run.output.executionId }}' }],
    ['a list of IDs', { 'execution-ids': ['a', 'b'] }],
    ['settled mode', { 'execution-ids': 'a', mode: 'settled' }],
    ['step references', { 'from-steps': ['fan_out', 'enrich'] }],
  ])('accepts %s', (_label, withConfig) => {
    expect(
      WorkflowAwaitExecutionsStepSchema.safeParse({ ...baseStep, with: withConfig }).success
    ).toBe(true);
  });

  it('accepts a step-level timeout', () => {
    expect(
      WorkflowAwaitExecutionsStepSchema.safeParse({
        ...baseStep,
        timeout: '10m',
        with: { 'execution-ids': 'a' },
      }).success
    ).toBe(true);
  });

  it.each([
    ['neither from-steps nor execution-ids', {}],
    ['both from-steps and execution-ids', { 'from-steps': ['fan_out'], 'execution-ids': 'a' }],
    ['an empty from-steps list', { 'from-steps': [] }],
    ['a templated step name', { 'from-steps': ['{{ inputs.step }}'] }],
    ['an empty ID', { 'execution-ids': '' }],
    ['an empty list', { 'execution-ids': [] }],
    [
      'more IDs than the limit',
      {
        'execution-ids': Array.from(
          { length: WORKFLOW_AWAIT_EXECUTIONS_MAX_IDS + 1 },
          (_, i) => `e${i}`
        ),
      },
    ],
    ['an unknown mode', { 'execution-ids': 'a', mode: 'all' }],
  ])('rejects %s', (_label, withConfig) => {
    expect(
      WorkflowAwaitExecutionsStepSchema.safeParse({ ...baseStep, with: withConfig }).success
    ).toBe(false);
  });

  it('explains the either/or rule', () => {
    const result = WorkflowAwaitExecutionsStepSchema.safeParse({ ...baseStep, with: {} });
    expect(result.error?.issues[0].message).toBe(AWAIT_EXECUTIONS_SOURCE_MESSAGE);
  });
});

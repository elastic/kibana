/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import {
  CONNECTOR_ID_MAX_LENGTH,
  type ConnectorContractUnion,
  type CustomTriggerSchemaInput,
  generateYamlSchemaFromConnectors,
  getWorkflowJsonSchema,
} from '../..';

const BASE_WORKFLOW = {
  name: 'test',
  triggers: [{ type: 'manual' }],
};

describe('generateYamlSchemaFromConnectors', () => {
  it.each<{ format: string; triggers: CustomTriggerSchemaInput[] }>([
    {
      format: 'strings',
      triggers: ['cases.updated', 'slack.message', 'slack.reaction'],
    },
    {
      format: 'objects',
      triggers: [
        { id: 'cases.updated' },
        { id: 'slack.message', requiresConnectorId: true },
        { id: 'slack.reaction', requiresConnectorId: true },
      ],
    },
    {
      format: 'mixed strings and objects',
      triggers: [
        'cases.updated',
        { id: 'slack.message', requiresConnectorId: true },
        { id: 'slack.reaction', requiresConnectorId: true },
      ],
    },
  ])('generates identical JSON schemas regardless of trigger order for $format', ({ triggers }) => {
    const reversedTriggers = triggers.toReversed();
    const originalOrder = [...reversedTriggers];
    const schema = getWorkflowJsonSchema(generateYamlSchemaFromConnectors([], triggers));
    const reversedSchema = getWorkflowJsonSchema(
      generateYamlSchemaFromConnectors([], reversedTriggers)
    );

    expect(schema).not.toBeNull();
    expect(reversedSchema).toEqual(schema);
    expect(reversedTriggers).toEqual(originalOrder);
  });

  describe('strict mode', () => {
    it('should generate a valid YAML schema from connectors', () => {
      const connectors: ConnectorContractUnion[] = [
        {
          summary: 'Console',
          description: 'Console',
          type: 'console',
          paramsSchema: z.object({
            message: z.string(),
          }),
          outputSchema: z.object({
            message: z.string(),
          }),
        },
      ];
      const schema = generateYamlSchemaFromConnectors(connectors);
      expect(schema).toBeDefined();
    });

    it('rejects an empty steps array when the other required fields are valid', () => {
      const connectors: ConnectorContractUnion[] = [
        {
          summary: 'Console',
          description: 'Console',
          type: 'console',
          paramsSchema: z.object({
            message: z.string(),
          }),
          outputSchema: z.object({
            message: z.string(),
          }),
        },
      ];
      const schema = generateYamlSchemaFromConnectors(connectors);

      expect(() =>
        schema.parse({
          ...BASE_WORKFLOW,
          steps: [],
        })
      ).toThrow();
    });
  });

  describe('unknown step types', () => {
    const schema = generateYamlSchemaFromConnectors([]);
    const waitStep = { name: 'pause', type: 'wait', with: { duration: '1s' } };
    const inLoop = (step: Record<string, unknown>) => ({
      name: 'loop',
      type: 'foreach',
      foreach: '{{ inputs.items }}',
      steps: [step],
    });
    // `merge` was a built-in step type that never ran. This is a complete snippet that
    // used to validate, so it fails only because the type is gone.
    const unknownSteps = [
      { name: 'combine', type: 'merge', sources: ['a', 'b'], steps: [waitStep] },
      { name: 'unknown', type: 'not.a.step' },
    ];

    it.each(unknownSteps)('rejects type "$type" at the workflow root', (step) => {
      expect(schema.safeParse({ ...BASE_WORKFLOW, steps: [step] }).success).toBe(false);
    });

    it.each(unknownSteps)('rejects type "$type" inside a container step', (step) => {
      expect(schema.safeParse({ ...BASE_WORKFLOW, steps: [inLoop(step)] }).success).toBe(false);
    });

    it('accepts the same container with a known step type', () => {
      expect(schema.safeParse({ ...BASE_WORKFLOW, steps: [inLoop(waitStep)] }).success).toBe(true);
    });
  });

  describe('with field optionality', () => {
    it('does not require `with` for a step whose paramsSchema has no fields', () => {
      const connectors: ConnectorContractUnion[] = [
        {
          summary: 'No-input step',
          description: null,
          type: 'data.parseJson',
          paramsSchema: z.object({}),
          outputSchema: z.unknown(),
        },
      ];
      const schema = generateYamlSchemaFromConnectors(connectors);
      // Should parse fine without `with`
      expect(() =>
        schema.parse({
          ...BASE_WORKFLOW,
          steps: [{ name: 'parse', type: 'data.parseJson' }],
        })
      ).not.toThrow();
    });

    it('does not require `with` for a step whose paramsSchema has only optional fields', () => {
      const connectors: ConnectorContractUnion[] = [
        {
          summary: 'All-optional step',
          description: null,
          type: 'my.step',
          paramsSchema: z.object({ message: z.string().optional() }),
          outputSchema: z.unknown(),
        },
      ];
      const schema = generateYamlSchemaFromConnectors(connectors);
      expect(() =>
        schema.parse({
          ...BASE_WORKFLOW,
          steps: [{ name: 'step', type: 'my.step' }],
        })
      ).not.toThrow();
    });

    it('rejects a step connector-id longer than CONNECTOR_ID_MAX_LENGTH', () => {
      const connectors: ConnectorContractUnion[] = [
        {
          summary: 'Slack',
          description: null,
          type: 'slack',
          hasConnectorId: 'required',
          paramsSchema: z.object({ message: z.string().optional() }),
          outputSchema: z.unknown(),
        },
      ];
      const schema = generateYamlSchemaFromConnectors(connectors);

      expect(
        schema.safeParse({
          ...BASE_WORKFLOW,
          steps: [
            {
              name: 'notify',
              type: 'slack',
              'connector-id': 'x'.repeat(CONNECTOR_ID_MAX_LENGTH + 1),
            },
          ],
        }).success
      ).toBe(false);

      expect(
        schema.safeParse({
          ...BASE_WORKFLOW,
          steps: [
            {
              name: 'notify',
              type: 'slack',
              'connector-id': 'x'.repeat(CONNECTOR_ID_MAX_LENGTH),
            },
          ],
        }).success
      ).toBe(true);
    });

    it('requires `with` for a step that has required params', () => {
      const connectors: ConnectorContractUnion[] = [
        {
          summary: 'Required-input step',
          description: null,
          type: 'my.requiredStep',
          paramsSchema: z.object({ message: z.string() }),
          outputSchema: z.unknown(),
        },
      ];
      const schema = generateYamlSchemaFromConnectors(connectors);
      expect(() =>
        schema.parse({
          ...BASE_WORKFLOW,
          steps: [{ name: 'step', type: 'my.requiredStep' }],
        })
      ).toThrow();
    });
  });

  describe('lazy step union memoization', () => {
    it('returns the same discriminated union instance across visits', () => {
      const connectors: ConnectorContractUnion[] = [
        {
          summary: 'A',
          description: null,
          type: 'a.step',
          paramsSchema: z.object({}),
          outputSchema: z.unknown(),
        },
        {
          summary: 'B',
          description: null,
          type: 'b.step',
          paramsSchema: z.object({}),
          outputSchema: z.unknown(),
        },
      ];

      const schema = generateYamlSchemaFromConnectors(connectors) as z.ZodObject;
      const stepsArray = schema.shape.steps as z.ZodArray<z.ZodLazy<z.ZodType>>;
      const lazy = stepsArray.def.element as z.ZodLazy<z.ZodType>;
      const getter = (lazy as unknown as { _def: { getter: () => z.ZodType } })._def.getter;

      const first = getter();
      const second = getter();
      // Required for `z.toJSONSchema({ reused: 'ref' })` to dedupe via `$ref`.
      expect(first).toBe(second);
    });

    it('rejects a malformed `steps` mapping quickly', () => {
      const connectors: ConnectorContractUnion[] = Array.from({ length: 40 }, (_, i) => ({
        summary: `Connector ${i}`,
        description: null,
        type: `conn.${i}`,
        paramsSchema: z.object({ message: z.string().optional() }),
        outputSchema: z.unknown(),
      }));

      const schema = generateYamlSchemaFromConnectors(connectors);

      // Shape produced by pasting steps without a leading dash: `steps`
      // becomes a map instead of an array.
      const start = Date.now();
      const result = schema.safeParse({
        ...BASE_WORKFLOW,
        steps: { name: 'filter_results', type: 'conn.0' },
      });
      const elapsed = Date.now() - start;

      expect(result.success).toBe(false);
      expect(elapsed).toBeLessThan(500);
    });
  });

  describe('section steps', () => {
    const connectors: ConnectorContractUnion[] = [
      {
        summary: 'Console',
        description: 'Console',
        type: 'console',
        paramsSchema: z.object({ message: z.string() }),
        outputSchema: z.object({ message: z.string() }),
      },
    ];
    const strictSchema = generateYamlSchemaFromConnectors(connectors);
    const log = { name: 'log', type: 'console', with: { message: 'hi' } };
    const emptySection = { name: 'later', type: 'section', steps: [] };

    it('accepts a section, an empty section and sections inside every kind of body', () => {
      const workflow = {
        ...BASE_WORKFLOW,
        steps: [
          { name: 'ingest', type: 'section', title: 'Ingest', steps: [log] },
          emptySection,
          {
            name: 'branch',
            type: 'if',
            condition: 'a : b',
            steps: [{ name: 'in_then', type: 'section', steps: [{ ...log, name: 'then_log' }] }],
            else: [{ ...emptySection, name: 'in_else' }],
          },
          {
            name: 'loop',
            type: 'foreach',
            foreach: '{{ items }}',
            steps: [{ name: 'in_loop', type: 'section', steps: [{ ...log, name: 'loop_log' }] }],
          },
          {
            name: 'guarded',
            type: 'console',
            with: { message: 'x' },
            'on-failure': { fallback: [{ ...emptySection, name: 'in_fallback' }] },
          },
        ],
      };

      expect(strictSchema.safeParse(workflow).success).toBe(true);
    });

    it('still validates the steps inside a section', () => {
      const result = strictSchema.safeParse({
        ...BASE_WORKFLOW,
        steps: [{ name: 'ingest', type: 'section', steps: [{ name: 'bad', type: 'console' }] }],
      });

      expect(result.success).toBe(false);
    });

    it.each(['if', 'on-failure', 'timeout', 'foreach', 'max-step-size'])(
      'rejects `%s` on a section instead of stripping it',
      (key) => {
        const value = key === 'on-failure' ? { continue: true } : 'x';
        const result = strictSchema.safeParse({
          ...BASE_WORKFLOW,
          steps: [{ name: 'ingest', type: 'section', steps: [log], [key]: value }],
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues.some((issue) => issue.path.includes(key))).toBe(true);
      }
    );

    it('lists `section` as a step type in the editor JSON schema', () => {
      const jsonSchema = JSON.stringify(getWorkflowJsonSchema(strictSchema));

      expect(jsonSchema).toContain('"const":"section"');
    });
  });

  describe('on-failure on built-in steps', () => {
    const onFailure = {
      continue: true,
      fallback: [
        {
          name: 'record_expiry',
          type: 'console',
          with: { message: 'expired' },
        },
      ],
    };
    const schema = generateYamlSchemaFromConnectors([
      {
        summary: 'Console',
        description: 'Console',
        type: 'console',
        paramsSchema: z.object({
          message: z.string(),
        }),
        outputSchema: z.object({
          message: z.string(),
        }),
      },
    ]);

    it.each([
      {
        name: 'gate',
        type: 'waitForApproval',
        with: { message: 'approve?' },
      },
      {
        name: 'ask',
        type: 'waitForInput',
        with: { message: 'input?' },
      },
      {
        name: 'run_child',
        type: 'workflow.execute',
        with: { 'workflow-id': 'child' },
      },
      {
        name: 'start_child',
        type: 'workflow.executeAsync',
        with: { 'workflow-id': 'child' },
      },
    ])('keeps fallback `with` on $type', (step) => {
      const result = schema.safeParse({
        ...BASE_WORKFLOW,
        steps: [{ ...step, 'on-failure': onFailure }],
      });

      expect(result.error).toBeUndefined();
      expect(result.success).toBe(true);
      expect(
        (result.data as { steps: Array<{ 'on-failure': unknown }> }).steps[0]['on-failure']
      ).toEqual(onFailure);
    });
  });

  describe('mock property scoping', () => {
    const schema = generateYamlSchemaFromConnectors([
      {
        summary: 'Console',
        description: 'Console',
        type: 'console',
        paramsSchema: z.object({
          message: z.string(),
        }),
        outputSchema: z.object({
          message: z.string(),
        }),
      },
    ]);

    it('accepts `mock` on atomic connector and data.set steps', () => {
      expect(
        schema.safeParse({
          ...BASE_WORKFLOW,
          steps: [
            {
              name: 's1',
              type: 'console',
              with: { message: 'hi' },
              mock: { output: { message: 'mocked' } },
            },
            {
              name: 's2',
              type: 'data.set',
              with: { foo: 'bar' },
              mock: { output: { foo: 'mocked' } },
            },
          ],
        }).success
      ).toBe(true);
    });

    it('keeps `mock` on workflow.awaitExecutions steps', () => {
      const mock = { output: { results: [] } };
      const parsed = schema.parse({
        ...BASE_WORKFLOW,
        steps: [
          {
            name: 'await',
            type: 'workflow.awaitExecutions',
            with: { 'from-steps': ['start'] },
            mock,
          },
        ],
      }) as { steps: Array<{ mock?: unknown }> };

      expect(parsed.steps[0].mock).toEqual(mock);
    });

    it('does not include `mock` in the shape of structural steps like `if` and `foreach`', () => {
      const parsed = schema.parse({
        ...BASE_WORKFLOW,
        steps: [
          {
            name: 'check',
            type: 'if',
            condition: 'true',
            mock: { output: true },
            steps: [
              {
                name: 's1',
                type: 'console',
                with: { message: 'hi' },
                mock: { output: { message: 'mocked' } },
              },
            ],
          },
        ],
      }) as {
        steps: Array<{
          mock?: unknown;
          steps?: Array<{ mock?: unknown }>;
        }>;
      };

      expect(parsed.steps[0].mock).toBeUndefined();
      expect(parsed.steps[0].steps?.[0].mock).toEqual({ output: { message: 'mocked' } });
    });
  });
});

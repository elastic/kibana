/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LineCounter, parseDocument } from 'yaml';
import { PARALLEL_MODE_REFINEMENT_MESSAGE } from '@kbn/workflows';
import { z } from '@kbn/zod/v4';
import { validateSchemaRefinements } from './validate_schema_refinements';
import { validateWorkflowYaml } from '../../../../common/lib/validate_workflow_yaml';
import { getWorkflowZodSchema } from '../../../../common/schema';
import { stepSchemas } from '../../../../common/step_schemas';

const EXACTLY_ONE_TARGET_MESSAGE = 'Set exactly one of agent_ids or agent_policy_ids';
const WAIT_TIMEOUT_MESSAGE = 'wait_timeout must be at most 30m';

const runQueryStepDefinition = {
  id: 'example.runQuery',
  label: 'Run query',
  description: 'Runs a query on the targets',
  category: 'kibana',
  inputSchema: z
    .object({
      query: z.string(),
      agent_ids: z.array(z.string()).optional(),
      agent_policy_ids: z.array(z.string()).optional(),
      wait_timeout: z
        .string()
        .refine((value) => value !== '31m', WAIT_TIMEOUT_MESSAGE)
        .optional(),
    })
    .refine((input) => (input.agent_ids === undefined) !== (input.agent_policy_ids === undefined), {
      message: EXACTLY_ONE_TARGET_MESSAGE,
    }),
  outputSchema: z.object({}),
};

const MISSING_TARGET_MESSAGE = 'Set a target';

const needsTargetStepDefinition = {
  id: 'example.needsTarget',
  label: 'Needs target',
  description: 'Needs a target',
  category: 'kibana',
  inputSchema: z
    .object({ target: z.string().optional() })
    .refine((input) => input.target !== undefined, {
      message: MISSING_TARGET_MESSAGE,
      path: ['target'],
    }),
  outputSchema: z.object({}),
};

const stepDefinitions = [runQueryStepDefinition, needsTargetStepDefinition];

jest
  .spyOn(stepSchemas, 'getAllRegisteredStepDefinitions')
  .mockReturnValue(stepDefinitions as never);
jest
  .spyOn(stepSchemas, 'getStepDefinition')
  .mockImplementation((id) => stepDefinitions.find((definition) => definition.id === id) as never);

const workflowZodSchema = getWorkflowZodSchema({}, []);

const workflowYaml = (steps: string[]): string =>
  ['name: refinements', 'triggers:', '  - type: manual', 'steps:', ...steps].join('\n');

const runQueryStep = (withLines: string[]): string[] => [
  '  - name: run_query',
  '    type: example.runQuery',
  '    with:',
  ...withLines.map((line) => `      ${line}`),
];

const validate = (yaml: string) => {
  const lineCounter = new LineCounter();
  parseDocument(yaml, { lineCounter });
  return validateSchemaRefinements(yaml, lineCounter, workflowZodSchema);
};

// The 1-based line and column of `text` in `yaml`, the way Monaco ranges count.
const positionOf = (yaml: string, text: string) => {
  const lines = yaml.split('\n');
  const lineIndex = lines.findIndex((line) => line.includes(text));
  return { line: lineIndex + 1, column: lines[lineIndex].indexOf(text) + 1 };
};

describe('validateSchemaRefinements', () => {
  it('marks the `with` key when a step input refinement fails', () => {
    const yaml = workflowYaml(
      runQueryStep(['query: q', 'agent_ids: [a]', 'agent_policy_ids: [b]'])
    );

    const results = validate(yaml);

    expect(results).toHaveLength(1);
    expect(results[0]).toEqual(
      expect.objectContaining({
        owner: 'schema-refinement-validation',
        ruleId: 'schemaViolation',
        severity: 'error',
        message: expect.stringContaining(EXACTLY_ONE_TARGET_MESSAGE),
        startLineNumber: positionOf(yaml, 'with:').line,
        startColumn: positionOf(yaml, 'with:').column,
      })
    );
  });

  it('marks the value when a refinement on a scalar fails', () => {
    const yaml = workflowYaml(runQueryStep(['query: q', 'agent_ids: [a]', 'wait_timeout: 31m']));

    const [result] = validate(yaml);

    expect(result.message).toContain(WAIT_TIMEOUT_MESSAGE);
    expect(result.startLineNumber).toBe(positionOf(yaml, '31m').line);
    expect(result.startColumn).toBe(positionOf(yaml, '31m').column);
  });

  it('marks the nearest existing key when a refinement points to a missing key', () => {
    const yaml = workflowYaml([
      '  - name: needs_target',
      '    type: example.needsTarget',
      '    with:',
      '      other: value',
    ]);

    const [result] = validate(yaml);

    expect(result.message).toContain(MISSING_TARGET_MESSAGE);
    expect(result.startLineNumber).toBe(positionOf(yaml, 'with:').line);
    expect(result.startColumn).toBe(positionOf(yaml, 'with:').column);
  });

  it('marks the `with` key when the input is a flow map', () => {
    const yaml = workflowYaml([
      '  - name: run_query',
      '    type: example.runQuery',
      '    with: { query: q, agent_ids: [a], agent_policy_ids: [b] }',
    ]);

    const [result] = validate(yaml);

    expect(result.message).toContain(EXACTLY_ONE_TARGET_MESSAGE);
    expect(result.startLineNumber).toBe(positionOf(yaml, 'with:').line);
    expect(result.startColumn).toBe(positionOf(yaml, 'with:').column);
  });

  it('marks the first entry when a refinement fails at the root', () => {
    const rootSchema = z
      .object({ min: z.number(), max: z.number() })
      .refine(({ min, max }) => min <= max, 'min must not be above max');
    const yaml = 'min: 2\nmax: 1';
    const lineCounter = new LineCounter();
    parseDocument(yaml, { lineCounter });

    const [result] = validateSchemaRefinements(yaml, lineCounter, rootSchema);

    expect(result).toEqual(
      expect.objectContaining({
        message: expect.stringContaining('min must not be above max'),
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: 7,
      })
    );
  });

  it('returns no results when a refinement throws', () => {
    const throwingSchema = z.object({ name: z.string() }).refine(() => {
      throw new Error('refine failed');
    });
    const yaml = 'name: refinements';
    const lineCounter = new LineCounter();
    parseDocument(yaml, { lineCounter });

    expect(validateSchemaRefinements(yaml, lineCounter, throwingSchema)).toEqual([]);
  });

  it('marks refinements in nested steps', () => {
    const yaml = workflowYaml([
      '  - name: check',
      '    type: if',
      '    condition: "true"',
      '    steps:',
      ...runQueryStep(['query: q']).map((line) => `    ${line}`),
    ]);

    const results = validate(yaml);

    expect(results).toHaveLength(1);
    expect(results[0].startLineNumber).toBe(positionOf(yaml, 'with:').line);
  });

  it('skips a refinement on a template value, like the server', () => {
    const yaml = workflowYaml(
      runQueryStep(['query: q', 'agent_ids: [a]', 'wait_timeout: "{{ inputs.timeout }}"'])
    );

    expect(validate(yaml)).toEqual([]);
  });

  it('leaves issues JSON Schema can express to the YAML schema markers', () => {
    const yaml = workflowYaml(runQueryStep(['query: 1', 'agent_ids: [a]']));

    expect(validate(yaml)).toEqual([]);
  });

  it('marks a parallel step with both foreach and branches on its first line', () => {
    const yaml = workflowYaml([
      '  - name: fan_out',
      '    type: parallel',
      '    foreach: "{{ [1, 2] }}"',
      '    branches:',
      '      - name: a',
      '        steps:',
      '          - name: a1',
      '            type: console',
      '            with:',
      '              message: a',
      '      - name: b',
      '        steps:',
      '          - name: b1',
      '            type: console',
      '            with:',
      '              message: b',
      '    steps:',
      '      - name: body',
      '        type: console',
      '        with:',
      '          message: body',
    ]);

    const results = validate(yaml);

    expect(results).toHaveLength(1);
    expect(results[0].message).toContain(PARALLEL_MODE_REFINEMENT_MESSAGE);
    expect(results[0]).toEqual(
      expect.objectContaining({
        startLineNumber: positionOf(yaml, 'name: fan_out').line,
        startColumn: positionOf(yaml, 'name: fan_out').column,
        endLineNumber: positionOf(yaml, 'name: fan_out').line,
      })
    );
  });

  it('accepts a valid workflow', () => {
    const yaml = workflowYaml(runQueryStep(['query: q', 'agent_policy_ids: [b]']));

    expect(validate(yaml)).toEqual([]);
  });

  it('ignores YAML that does not parse', () => {
    expect(validate('name: [unclosed')).toEqual([]);
  });

  it('reports the same rule and messages as the server', async () => {
    const yaml = workflowYaml([
      ...runQueryStep(['query: q', 'agent_ids: [a]', 'agent_policy_ids: [b]']),
      ...runQueryStep(['query: q', 'agent_ids: [a]', 'wait_timeout: 31m']).map((line) =>
        line.replace('name: run_query', 'name: run_query_2')
      ),
    ]);

    const { diagnostics } = await validateWorkflowYaml(yaml, workflowZodSchema);

    expect(validate(yaml).map(({ ruleId, message }) => ({ ruleId, message }))).toEqual(
      diagnostics.map(({ ruleId, message }) => ({ ruleId, message }))
    );
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JSONSchema7 } from 'json-schema';
import type { LineCounter } from 'yaml';
import YAML, { Scalar } from 'yaml';
import { validateWorkflowInputs } from './validate_workflow_inputs';
import type { WorkflowsResponse } from '../../../entities/workflows/model/types';
import type {
  StepInfo,
  StepPropInfo,
  WorkflowLookup,
} from '../../../entities/workflows/store/workflow_detail/utils/build_workflow_lookup';
import { buildWorkflowLookup } from '../../../entities/workflows/store/workflow_detail/utils/build_workflow_lookup';
import { createStepInfo } from '../../../shared/test_utils';

const mockLineCounter: LineCounter = {
  linePos: (offset: number) => ({ line: offset + 1, col: 1 }),
  lineStarts: [],
  addNewLine(offset: number): number {
    return offset + 1;
  },
};

function createScalar(value: unknown): Scalar<unknown> {
  const scalar = new Scalar(value);
  scalar.range = [0, 10, 10];
  return scalar;
}

function createPropInfo(
  path: string[],
  value: unknown,
  keyRange?: [number, number, number],
  valueRange?: [number, number, number]
): StepPropInfo {
  const keyNode = createScalar(path[path.length - 1]);
  const valueNode = createScalar(value);
  if (keyRange) {
    keyNode.range = keyRange;
  }
  if (valueRange) {
    valueNode.range = valueRange;
  }
  return { path, keyNode, valueNode };
}

function createWorkflowExecuteStep(
  stepId: string,
  workflowId: string,
  inputEntries: Record<string, unknown> = {},
  options: { stepType?: string; workflowIdRange?: [number, number, number] } = {}
): StepInfo {
  const { stepType = 'workflow.execute', workflowIdRange = [20, 30, 30] } = options;
  const propInfos: Record<string, StepPropInfo> = {
    name: createPropInfo(['name'], stepId),
    type: createPropInfo(['type'], stepType),
    'with.workflow-id': createPropInfo(
      ['with', 'workflow-id'],
      workflowId,
      undefined,
      workflowIdRange
    ),
  };

  let inputOffset = 40;
  for (const [key, value] of Object.entries(inputEntries)) {
    const keyRange: [number, number, number] = [
      inputOffset,
      inputOffset + key.length,
      inputOffset + key.length,
    ];
    propInfos[`with.inputs.${key}`] = createPropInfo(['with', 'inputs', key], value, keyRange);
    inputOffset += 20;
  }

  return createStepInfo({ stepId, stepType, propInfos });
}

function createWorkflowsResponse(
  entries: Array<{
    id: string;
    name: string;
    properties?: Record<string, JSONSchema7>;
    required?: string[];
  }>
): WorkflowsResponse {
  const workflows: WorkflowsResponse['workflows'] = {};
  for (const entry of entries) {
    workflows[entry.id] = {
      id: entry.id,
      name: entry.name,
      inputsSchema: entry.properties
        ? ({
            properties: entry.properties,
            required: entry.required ?? [],
          } as WorkflowsResponse['workflows'][string]['inputsSchema'])
        : undefined,
    };
  }
  return { workflows, totalWorkflows: entries.length };
}

describe('validateWorkflowInputs', () => {
  describe('when workflows response is null', () => {
    it('should return empty array', () => {
      const lookup: WorkflowLookup = { steps: {} };
      const results = validateWorkflowInputs(lookup, null, mockLineCounter);
      expect(results).toHaveLength(0);
    });
  });

  describe('when no workflow.execute steps exist', () => {
    it('should return empty array', () => {
      const lookup: WorkflowLookup = {
        steps: {
          'my-step': {
            stepId: 'my-step',
            stepType: 'slack',
            stepYamlNode: {} as any,
            path: ['steps', 0],
            lineStart: 1,
            lineEnd: 5,
            propInfos: {},
          },
        },
      };
      const workflows = createWorkflowsResponse([]);
      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);
      expect(results).toHaveLength(0);
    });
  });

  describe('when workflow-id is a liquid template', () => {
    it('should skip validation', () => {
      const lookup: WorkflowLookup = {
        steps: {
          'my-step': createWorkflowExecuteStep('my-step', '${{ inputs.workflow_id }}', {
            unknown_key: 'value',
          }),
        },
      };
      const workflows = createWorkflowsResponse([
        { id: 'child-wf', name: 'Child Workflow', properties: { field1: { type: 'string' } } },
      ]);
      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);
      expect(results).toHaveLength(0);
    });
  });

  describe('when child workflow is not found', () => {
    it('should report error for invalid workflow-id', () => {
      const lookup: WorkflowLookup = {
        steps: {
          'my-step': createWorkflowExecuteStep('my-step', 'non-existent-wf', {
            field1: 'value',
          }),
        },
      };
      const workflows = createWorkflowsResponse([]);
      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);
      expect(results).toHaveLength(1);
      expect(results[0].severity).toBe('error');
      expect(results[0].message).toContain('Workflow not found');
      expect(results[0].message).toContain('non-existent-wf');
      expect(results[0].owner).toBe('workflow-inputs-validation');
    });
  });

  describe('when child workflow has no inputsSchema', () => {
    it('should skip validation', () => {
      const lookup: WorkflowLookup = {
        steps: {
          'my-step': createWorkflowExecuteStep('my-step', 'child-wf', {
            field1: 'value',
          }),
        },
      };
      const workflows = createWorkflowsResponse([{ id: 'child-wf', name: 'Child' }]);
      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);
      expect(results).toHaveLength(0);
    });
  });

  describe('unknown input keys', () => {
    it('should report warning for unknown input keys', () => {
      const lookup: WorkflowLookup = {
        steps: {
          'my-step': createWorkflowExecuteStep('my-step', 'child-wf', {
            valid_field: 'value',
            unknown_field: 'value',
          }),
        },
      };
      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: { valid_field: { type: 'string' } },
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);

      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({
        severity: 'warning',
        owner: 'workflow-inputs-validation',
        ruleId: 'unknownInputKey',
      });
      expect(results[0].message).toContain('unknown_field');
      expect(results[0].message).toContain('Child Workflow');
      expect(results[0].message).toContain('valid_field');
    });

    it('should report multiple unknown keys', () => {
      const lookup: WorkflowLookup = {
        steps: {
          'my-step': createWorkflowExecuteStep('my-step', 'child-wf', {
            bad1: 'value1',
            bad2: 'value2',
          }),
        },
      };
      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: { good_field: { type: 'string' } },
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);

      expect(results).toHaveLength(2);
      expect(results.every((r) => r.severity === 'warning')).toBe(true);
      expect(results[0].message).toContain('bad1');
      expect(results[1].message).toContain('bad2');
    });
  });

  describe('missing required inputs', () => {
    it('should report error for missing required inputs', () => {
      const lookup: WorkflowLookup = {
        steps: {
          'my-step': createWorkflowExecuteStep('my-step', 'child-wf', {}),
        },
      };
      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: { required_field: { type: 'string' } },
          required: ['required_field'],
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);

      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({
        severity: 'error',
        owner: 'workflow-inputs-validation',
        ruleId: 'missingRequiredInput',
      });
      expect(results[0].message).toContain('required_field');
      expect(results[0].message).toContain('Child Workflow');
    });

    it('should not report error when required inputs are provided', () => {
      const lookup: WorkflowLookup = {
        steps: {
          'my-step': createWorkflowExecuteStep('my-step', 'child-wf', {
            required_field: 'value',
          }),
        },
      };
      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: { required_field: { type: 'string' } },
          required: ['required_field'],
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);

      expect(results).toHaveLength(0);
    });

    it('should report multiple missing required fields', () => {
      const lookup: WorkflowLookup = {
        steps: {
          'my-step': createWorkflowExecuteStep('my-step', 'child-wf', {}),
        },
      };
      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: {
            field_a: { type: 'string' },
            field_b: { type: 'number' },
          },
          required: ['field_a', 'field_b'],
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);

      expect(results).toHaveLength(2);
      expect(results.every((r) => r.severity === 'error')).toBe(true);
      expect(results[0].message).toContain('field_a');
      expect(results[1].message).toContain('field_b');
    });
  });

  describe('text template values', () => {
    const workflows = createWorkflowsResponse([
      {
        id: 'child-wf',
        name: 'Child Workflow',
        properties: {
          kind: { type: 'string', enum: ['bug', 'idea'] },
          count: { type: 'number' },
          label: { type: ['string', 'null'] },
        },
      },
    ]);
    const validate = (inputs: Record<string, unknown>) =>
      validateWorkflowInputs(
        { steps: { 'my-step': createWorkflowExecuteStep('my-step', 'child-wf', inputs) } },
        workflows,
        mockLineCounter
      );

    it('does not check the template text against an enum', () => {
      expect(validate({ kind: '{{ inputs.kind }}', label: '{{ inputs.label }}' })).toEqual([]);
    });

    it('reports a template for an input that takes no text', () => {
      const results = validate({ count: '{{ inputs.count }}' });
      expect(results).toEqual([expect.objectContaining({ ruleId: 'invalidInputType' })]);
      expect(results[0].message).toContain('renders as text');
      expect(validate({ count: '${{ inputs.count }}' })).toEqual([]);
    });
  });

  describe('if/then/else rules of the child inputs', () => {
    const workflows: WorkflowsResponse = {
      totalWorkflows: 1,
      workflows: {
        'child-wf': {
          id: 'child-wf',
          name: 'Child Workflow',
          inputsSchema: {
            properties: { kind: { type: 'string', enum: ['bug', 'idea'] } },
            required: ['kind'],
            if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
            then: { properties: { steps: { type: 'string' } }, required: ['steps'] },
          } as WorkflowsResponse['workflows'][string]['inputsSchema'],
        },
      },
    };
    const validate = (inputs: Record<string, unknown>) =>
      validateWorkflowInputs(
        { steps: { 'my-step': createWorkflowExecuteStep('my-step', 'child-wf', inputs) } },
        workflows,
        mockLineCounter
      );

    it('requires a field of the branch that the static values select', () => {
      const results = validate({ kind: 'bug' });
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ ruleId: 'missingRequiredInput' });
      expect(results[0].message).toContain('steps');
    });

    it('knows a branch field, and requires nothing more when the branch does not apply', () => {
      expect(validate({ kind: 'bug', steps: 'open it' })).toEqual([]);
      expect(validate({ kind: 'idea' })).toEqual([]);
    });

    const validateWith = (inputsSchema: Record<string, unknown>, inputs: Record<string, unknown>) =>
      validateWorkflowInputs(
        { steps: { 'my-step': createWorkflowExecuteStep('my-step', 'child-wf', inputs) } },
        {
          totalWorkflows: 1,
          workflows: {
            'child-wf': {
              id: 'child-wf',
              name: 'Child Workflow',
              inputsSchema: inputsSchema as WorkflowsResponse['workflows'][string]['inputsSchema'],
            },
          },
        },
        mockLineCounter
      );

    it('picks the branch from a nested default, as a run does', () => {
      const results = validateWith(
        {
          properties: {
            config: { type: 'object', properties: { kind: { type: 'string', default: 'bug' } } },
          },
          if: {
            properties: { config: { properties: { kind: { const: 'bug' } }, required: ['kind'] } },
          },
          then: { properties: { steps: { type: 'string' } } },
          else: { properties: { use_case: { type: 'string' } }, required: ['use_case'] },
        },
        { config: {} }
      );
      expect(results).toEqual([]);
    });

    it('does not pick a branch from the `[]` that an omitted array gets', () => {
      const results = validateWith(
        {
          properties: { tags: { type: 'array', items: { type: 'string' } } },
          if: { required: ['tags'] },
          then: { properties: { reason: { type: 'string' } }, required: ['reason'] },
        },
        {}
      );
      expect(results).toEqual([]);
    });

    it('checks a schema that declares its fields only in branches', () => {
      const results = validateWith(
        {
          if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
          then: {
            properties: { kind: { type: 'string' }, steps: { type: 'string' } },
            required: ['steps'],
          },
        },
        { kind: 'bug' }
      );
      expect(results).toEqual([
        expect.objectContaining({ message: expect.stringContaining('steps') }),
      ]);
    });

    it('does not require a branch field that has a default', () => {
      const results = validateWith(
        {
          properties: { kind: { type: 'string' } },
          if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
          then: { properties: { steps: { type: 'string', default: 'none' } }, required: ['steps'] },
        },
        { kind: 'bug' }
      );
      expect(results).toEqual([]);
    });

    it('picks no branch when a value has a template inside its text', () => {
      const withElse: WorkflowsResponse = {
        totalWorkflows: 1,
        workflows: {
          'child-wf': {
            id: 'child-wf',
            name: 'Child Workflow',
            inputsSchema: {
              properties: { kind: { type: 'string' } },
              if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
              then: { properties: { steps: { type: 'string' } }, required: ['steps'] },
              else: { properties: { use_case: { type: 'string' } }, required: ['use_case'] },
            } as WorkflowsResponse['workflows'][string]['inputsSchema'],
          },
        },
      };
      const results = validateWorkflowInputs(
        {
          steps: {
            'my-step': createWorkflowExecuteStep('my-step', 'child-wf', {
              kind: 'b{{ inputs.suffix }}',
            }),
          },
        },
        withElse,
        mockLineCounter
      );
      expect(results).toEqual([]);
    });

    it('does not write to the object prototype for a __proto__ input path', () => {
      validate({
        kind: 'bug',
        '__proto__.polluted': 'yes',
        'constructor.prototype.polluted': 'yes',
      });
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });

    it('picks the branch from a nested input value', () => {
      const nested: WorkflowsResponse = {
        totalWorkflows: 1,
        workflows: {
          'child-wf': {
            id: 'child-wf',
            name: 'Child Workflow',
            inputsSchema: {
              properties: {
                contact: { type: 'object', properties: { channel: { type: 'string' } } },
                email: { type: 'string' },
                phone: { type: 'string' },
              },
              if: {
                properties: { contact: { properties: { channel: { const: 'email' } } } },
                required: ['contact'],
              },
              then: { required: ['email'] },
              else: { required: ['phone'] },
            } as WorkflowsResponse['workflows'][string]['inputsSchema'],
          },
        },
      };
      const results = validateWorkflowInputs(
        {
          steps: {
            'my-step': createWorkflowExecuteStep('my-step', 'child-wf', {
              'contact.channel': 'email',
              email: 'a@b.c',
            }),
          },
        },
        nested,
        mockLineCounter
      );
      expect(results).toEqual([]);
    });

    it('checks the type of a field against the branch that applies', () => {
      const typed: WorkflowsResponse = {
        totalWorkflows: 1,
        workflows: {
          'child-wf': {
            id: 'child-wf',
            name: 'Child Workflow',
            inputsSchema: {
              properties: { kind: { type: 'string' } },
              if: { properties: { kind: { const: 'text' } }, required: ['kind'] },
              then: { properties: { value: { type: 'string' } } },
              else: { properties: { value: { type: 'number' } } },
            } as WorkflowsResponse['workflows'][string]['inputsSchema'],
          },
        },
      };
      const check = (inputs: Record<string, unknown>) =>
        validateWorkflowInputs(
          { steps: { 'my-step': createWorkflowExecuteStep('my-step', 'child-wf', inputs) } },
          typed,
          mockLineCounter
        );
      expect(check({ kind: 'count', value: 42 })).toEqual([]);
      expect(check({ kind: 'text', value: 42 })).toEqual([
        expect.objectContaining({ ruleId: 'invalidInputType' }),
      ]);
    });

    it('requires only the root fields when a value is a template', () => {
      expect(validate({ kind: '${{ inputs.kind }}' })).toEqual([]);
      expect(validate({ kind: '{{ inputs.kind }}' })).toEqual([]);
    });
  });

  describe('combined unknown and missing required', () => {
    it('should report both unknown keys and missing required fields', () => {
      const lookup: WorkflowLookup = {
        steps: {
          'my-step': createWorkflowExecuteStep('my-step', 'child-wf', {
            wrong_field: 'value',
          }),
        },
      };
      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: { required_field: { type: 'string' } },
          required: ['required_field'],
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);

      expect(results).toHaveLength(2);
      const unknownResult = results.find((r) => r.severity === 'warning');
      const missingResult = results.find((r) => r.severity === 'error');
      expect(unknownResult?.message).toContain('wrong_field');
      expect(missingResult?.message).toContain('required_field');
    });
  });

  describe('workflow.executeAsync steps', () => {
    it('should validate inputs for workflow.executeAsync steps', () => {
      const lookup: WorkflowLookup = {
        steps: {
          'my-step': createWorkflowExecuteStep(
            'my-step',
            'child-wf',
            { unknown: 'val' },
            {
              stepType: 'workflow.executeAsync',
            }
          ),
        },
      };
      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: { valid_field: { type: 'string' } },
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);

      expect(results).toHaveLength(1);
      expect(results[0].severity).toBe('warning');
      expect(results[0].message).toContain('unknown');
    });
  });

  describe('inputs as liquid template value', () => {
    it('should skip validation when inputs is a liquid template scalar', () => {
      const step = createWorkflowExecuteStep('my-step', 'child-wf', {});
      step.propInfos['with.inputs'] = createPropInfo(
        ['with', 'inputs'],
        '${{ steps.prepare.output }}'
      );

      const lookup: WorkflowLookup = { steps: { 'my-step': step } };
      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: { required_field: { type: 'string' } },
          required: ['required_field'],
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);

      expect(results).toHaveLength(0);
    });
  });

  describe('multiple workflow.execute steps', () => {
    it('should validate all workflow.execute steps independently', () => {
      const lookup: WorkflowLookup = {
        steps: {
          'step-1': createWorkflowExecuteStep('step-1', 'wf-a', { unknown: 'val' }),
          'step-2': createWorkflowExecuteStep('step-2', 'wf-b', {}),
        },
      };
      const workflows = createWorkflowsResponse([
        {
          id: 'wf-a',
          name: 'Workflow A',
          properties: { valid: { type: 'string' } },
        },
        {
          id: 'wf-b',
          name: 'Workflow B',
          properties: { needed: { type: 'string' } },
          required: ['needed'],
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);

      expect(results).toHaveLength(2);
      const warningResult = results.find((r) => r.severity === 'warning');
      const errorResult = results.find((r) => r.severity === 'error');
      expect(warningResult?.message).toContain('unknown');
      expect(warningResult?.message).toContain('Workflow A');
      expect(errorResult?.message).toContain('needed');
      expect(errorResult?.message).toContain('Workflow B');
    });
  });

  describe('valid inputs', () => {
    it('should return empty array when all inputs are valid', () => {
      const lookup: WorkflowLookup = {
        steps: {
          'my-step': createWorkflowExecuteStep('my-step', 'child-wf', {
            name: 'test',
            count: 5,
          }),
        },
      };
      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: {
            name: { type: 'string' },
            count: { type: 'number' },
          },
          required: ['name'],
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);

      expect(results).toHaveLength(0);
    });

    it('should accept optional inputs that are not provided', () => {
      const lookup: WorkflowLookup = {
        steps: {
          'my-step': createWorkflowExecuteStep('my-step', 'child-wf', {
            required_field: 'value',
          }),
        },
      };
      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: {
            required_field: { type: 'string' },
            optional_field: { type: 'string' },
          },
          required: ['required_field'],
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, mockLineCounter);

      expect(results).toHaveLength(0);
    });
  });

  describe('integration with real YAML parsing', () => {
    it('should detect unknown keys from parsed YAML', () => {
      const yaml = `
name: parent-workflow
version: "1"
steps:
  - name: call-child
    type: workflow.execute
    with:
      workflow-id: child-wf
      inputs:
        valid_field: hello
        unknown_field: world
`;
      const lineCounter = new YAML.LineCounter();
      const yamlDocument = YAML.parseDocument(yaml, { lineCounter });
      const lookup = buildWorkflowLookup(yamlDocument, lineCounter);

      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: { valid_field: { type: 'string' } },
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, lineCounter);

      expect(results).toHaveLength(1);
      expect(results[0].severity).toBe('warning');
      expect(results[0].message).toContain('unknown_field');
      expect(results[0].owner).toBe('workflow-inputs-validation');
      expect(results[0].startLineNumber).toBeGreaterThan(0);
    });

    it('should detect missing required inputs from parsed YAML', () => {
      const yaml = `
name: parent-workflow
version: "1"
steps:
  - name: call-child
    type: workflow.execute
    with:
      workflow-id: child-wf
      inputs:
        optional_field: hello
`;
      const lineCounter = new YAML.LineCounter();
      const yamlDocument = YAML.parseDocument(yaml, { lineCounter });
      const lookup = buildWorkflowLookup(yamlDocument, lineCounter);

      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: {
            required_field: { type: 'string' },
            optional_field: { type: 'string' },
          },
          required: ['required_field'],
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, lineCounter);

      expect(results).toHaveLength(1);
      expect(results[0].severity).toBe('error');
      expect(results[0].message).toContain('required_field');
      expect(results[0].owner).toBe('workflow-inputs-validation');
    });

    it('should return no errors for valid inputs from parsed YAML', () => {
      const yaml = `
name: parent-workflow
version: "1"
steps:
  - name: call-child
    type: workflow.execute
    with:
      workflow-id: child-wf
      inputs:
        name: test-name
        count: 5
`;
      const lineCounter = new YAML.LineCounter();
      const yamlDocument = YAML.parseDocument(yaml, { lineCounter });
      const lookup = buildWorkflowLookup(yamlDocument, lineCounter);

      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: {
            name: { type: 'string' },
            count: { type: 'number' },
          },
          required: ['name'],
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, lineCounter);

      expect(results).toHaveLength(0);
    });

    it('should handle workflow.execute step without inputs block', () => {
      const yaml = `
name: parent-workflow
version: "1"
steps:
  - name: call-child
    type: workflow.execute
    with:
      workflow-id: child-wf
`;
      const lineCounter = new YAML.LineCounter();
      const yamlDocument = YAML.parseDocument(yaml, { lineCounter });
      const lookup = buildWorkflowLookup(yamlDocument, lineCounter);

      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: { required_field: { type: 'string' } },
          required: ['required_field'],
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, lineCounter);

      expect(results).toHaveLength(1);
      expect(results[0].severity).toBe('error');
      expect(results[0].message).toContain('required_field');
    });

    it('should report error when input value has wrong type (e.g. string for boolean)', () => {
      const yaml = `
name: parent-workflow
version: "1"
steps:
  - name: wf
    type: workflow.execute
    with:
      workflow-id: child-wf
      inputs:
        a: "A"
        b: "aaa"
        c: {}
`;
      const lineCounter = new YAML.LineCounter();
      const yamlDocument = YAML.parseDocument(yaml, { lineCounter });
      const lookup = buildWorkflowLookup(yamlDocument, lineCounter);

      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Idler',
          properties: {
            a: { type: 'string', default: 'A' },
            b: { type: 'boolean', default: false },
            c: { type: 'object' },
          },
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, lineCounter);

      const typeErrors = results.filter((r) => r.severity === 'error');
      expect(typeErrors.length).toBeGreaterThanOrEqual(1);
      const bError = typeErrors.find((r) => r.message?.includes('b'));
      expect(bError).toBeDefined();
      expect(bError!.message).toContain('Idler');
      expect(bError!.owner).toBe('workflow-inputs-validation');
    });

    it('should skip type validation gracefully when schema conversion throws', () => {
      const yaml = `
name: parent-workflow
version: "1"
steps:
  - name: call-child
    type: workflow.execute
    with:
      workflow-id: child-wf
      inputs:
        field_with_bad_schema: "some value"
`;
      const lineCounter = new YAML.LineCounter();
      const yamlDocument = YAML.parseDocument(yaml, { lineCounter });
      const lookup = buildWorkflowLookup(yamlDocument, lineCounter);

      // A schema with a $ref that can't be resolved will cause resolveRef to return null,
      // and an internally contradictory schema (e.g. allOf with conflicting types) could
      // cause convertJsonSchemaToZod to throw. We simulate this with a malformed schema
      // containing an unresolvable $ref.
      const workflows = createWorkflowsResponse([
        {
          id: 'child-wf',
          name: 'Child Workflow',
          properties: {
            field_with_bad_schema: { $ref: 'http://external/unresolvable' } as JSONSchema7,
          },
        },
      ]);

      const results = validateWorkflowInputs(lookup, workflows, lineCounter);

      // No type error should be reported — the catch block silently passes validation
      // so that an unconvertible schema doesn't block the user from editing.
      expect(results.filter((r) => r.severity === 'error')).toHaveLength(0);
    });
  });
});

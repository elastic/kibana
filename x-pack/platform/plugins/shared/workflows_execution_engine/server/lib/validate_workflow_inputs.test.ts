/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { getInputsFromDefinition } from '@kbn/workflows/spec/lib/field_conversion';
import type { JsonModelSchemaType } from '@kbn/workflows/spec/schema/common/json_model_schema';
import { validateWorkflowInputs } from './validate_workflow_inputs';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';

jest.mock('@kbn/workflows/spec/lib/field_conversion', () => ({
  ...jest.requireActual('@kbn/workflows/spec/lib/field_conversion'),
  getInputsFromDefinition: jest.fn(),
}));

const mockGetInputsFromDefinition = getInputsFromDefinition as jest.MockedFunction<
  typeof getInputsFromDefinition
>;

describe('validateWorkflowInputs', () => {
  const executionId = 'exec-123';
  let mockRepository: jest.Mocked<Pick<WorkflowExecutionRepository, 'updateWorkflowExecution'>>;
  let mockLogger: jest.Mocked<Pick<Logger, 'error'>>;

  // Format-shape coverage (legacy array vs JSON Schema, root-level vs trigger-level
  // inputs, multiple manual triggers) is owned by the `getInputsFromDefinition` unit
  // tests in `field_conversion.test.ts`. Tests here mock that helper and only verify
  // the validator's own logic against whatever schema it returns.
  const stubWorkflowExecution: EsWorkflowExecution = {
    id: executionId,
    workflowId: 'workflow-1',
    spaceId: 'default',
    isTestRun: false,
    status: ExecutionStatus.RUNNING,
    context: {},
    workflowDefinition: {
      name: 'Test Workflow',
      enabled: true,
      version: '1',
      triggers: [],
      steps: [],
    },
    yaml: '',
    scopeStack: [],
    createdAt: '2023-01-01T00:00:00.000Z',
    startedAt: '2023-01-01T00:00:00.000Z',
    finishedAt: '2023-01-01T00:00:00.000Z',
    createdBy: 'test-user',
    duration: 0,
    error: null,
    cancelRequested: false,
  };

  const createWorkflowExecution = (
    context: Record<string, unknown> = {},
    overrides: Partial<EsWorkflowExecution> = {}
  ): EsWorkflowExecution => ({
    ...stubWorkflowExecution,
    ...overrides,
    context,
    workflowDefinition: {
      ...stubWorkflowExecution.workflowDefinition,
      ...overrides.workflowDefinition,
    },
  });

  const callValidate = (workflowExecution: EsWorkflowExecution) =>
    validateWorkflowInputs(
      workflowExecution,
      mockRepository as unknown as WorkflowExecutionRepository,
      mockLogger as unknown as Logger
    );

  const setInputsSchema = (schema: JsonModelSchemaType | undefined) => {
    mockGetInputsFromDefinition.mockReturnValue(schema);
  };

  beforeEach(() => {
    mockRepository = {
      updateWorkflowExecution: jest.fn().mockResolvedValue(undefined),
    };
    mockLogger = {
      error: jest.fn(),
    };
    mockGetInputsFromDefinition.mockReset();
    mockGetInputsFromDefinition.mockReturnValue(undefined);
  });

  it('should return true when workflow has no input definition', async () => {
    const result = await callValidate(createWorkflowExecution({ inputs: {} }));

    expect(result).toBe(true);
    expect(mockRepository.updateWorkflowExecution).not.toHaveBeenCalled();
  });

  it('should return true when input definition has no properties', async () => {
    setInputsSchema({ required: ['name'] } as JsonModelSchemaType);

    const result = await callValidate(createWorkflowExecution({ inputs: {} }));

    expect(result).toBe(true);
    expect(mockRepository.updateWorkflowExecution).not.toHaveBeenCalled();
  });

  it('validates against a typed additionalProperties schema without properties', async () => {
    setInputsSchema({
      type: 'object',
      additionalProperties: { type: 'string' },
      required: ['token'],
    } as JsonModelSchemaType);

    await expect(callValidate(createWorkflowExecution({ inputs: { token: 'abc' } }))).resolves.toBe(
      true
    );
    await expect(callValidate(createWorkflowExecution({ inputs: { token: 1 } }))).resolves.toBe(
      false
    );
    await expect(callValidate(createWorkflowExecution({ inputs: {} }))).resolves.toBe(false);
    expect(mockRepository.updateWorkflowExecution).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: ExecutionStatus.FAILED,
        error: expect.objectContaining({ message: expect.stringContaining('token') }),
      })
    );
  });

  it('should return true when all required inputs are provided', async () => {
    setInputsSchema({
      properties: {
        name: { type: 'string' },
        count: { type: 'number' },
      },
      required: ['name'],
    });

    const result = await callValidate(
      createWorkflowExecution({ inputs: { name: 'hello', count: 5 } })
    );

    expect(result).toBe(true);
    expect(mockRepository.updateWorkflowExecution).not.toHaveBeenCalled();
  });

  it('should return true when optional inputs are omitted', async () => {
    setInputsSchema({
      properties: {
        name: { type: 'string' },
        optionalField: { type: 'string' },
      },
      required: ['name'],
    });

    const result = await callValidate(createWorkflowExecution({ inputs: { name: 'hello' } }));

    expect(result).toBe(true);
  });

  it('should return true when a required input has a default and is not provided', async () => {
    setInputsSchema({
      properties: {
        name: { type: 'string', default: 'default-name' },
      },
      required: ['name'],
    });

    const result = await callValidate(createWorkflowExecution({ inputs: {} }));

    expect(result).toBe(true);
  });

  it('should return false and mark execution as FAILED when a required input is missing', async () => {
    setInputsSchema({
      properties: {
        name: { type: 'string' },
      },
      required: ['name'],
    });

    const result = await callValidate(createWorkflowExecution({ inputs: {} }));

    expect(result).toBe(false);
    expect(mockRepository.updateWorkflowExecution).toHaveBeenCalledWith({
      id: executionId,
      status: ExecutionStatus.FAILED,
      finishedAt: expect.any(String),
      error: {
        type: 'InputValidationError',
        message: expect.stringContaining('Workflow input validation failed'),
      },
    });
  });

  describe('with if/then/else rules', () => {
    const conditionalSchema = {
      properties: { kind: { type: 'string', enum: ['bug', 'idea'] } },
      required: ['kind'],
      if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
      then: {
        properties: {
          steps: { type: 'string' },
          severity: { type: 'string', default: 'low' },
        },
        required: ['steps'],
      },
    } as JsonModelSchemaType;

    it('fails the run when a field that the active branch requires is missing', async () => {
      setInputsSchema(conditionalSchema);

      const result = await callValidate(createWorkflowExecution({ inputs: { kind: 'bug' } }));

      expect(result).toBe(false);
      expect(mockRepository.updateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          status: ExecutionStatus.FAILED,
          error: expect.objectContaining({ message: expect.stringContaining('steps') }),
        })
      );
    });

    it('passes when the branch does not apply, and fills the defaults of an active branch', async () => {
      setInputsSchema(conditionalSchema);
      expect(await callValidate(createWorkflowExecution({ inputs: { kind: 'idea' } }))).toBe(true);
      expect(mockRepository.updateWorkflowExecution).not.toHaveBeenCalled();

      const execution = createWorkflowExecution({ inputs: { kind: 'bug', steps: 'open it' } });
      expect(await callValidate(execution)).toBe(true);
      expect(execution.context.inputs).toEqual({ kind: 'bug', steps: 'open it', severity: 'low' });
    });

    it('picks the branch from the rendered default of the checked field', async () => {
      setInputsSchema({
        ...conditionalSchema,
        properties: { kind: { type: 'string', default: '{{ consts.default_kind }}' } },
      } as JsonModelSchemaType);
      const execution = createWorkflowExecution(
        { inputs: { steps: 'open it' } },
        {
          workflowDefinition: {
            ...stubWorkflowExecution.workflowDefinition,
            consts: { default_kind: 'bug' },
          },
        }
      );

      expect(await callValidate(execution)).toBe(true);
      expect(execution.context.inputs).toEqual({ kind: 'bug', steps: 'open it', severity: 'low' });
    });

    it('applies a branch default over the default of the root field', async () => {
      setInputsSchema({
        ...conditionalSchema,
        properties: {
          kind: { type: 'string', enum: ['bug', 'idea'] },
          severity: { type: 'string', default: 'medium' },
        },
      } as JsonModelSchemaType);
      const execution = createWorkflowExecution({ inputs: { kind: 'bug', steps: 'open it' } });

      expect(await callValidate(execution)).toBe(true);
      expect(execution.context.inputs).toEqual({ kind: 'bug', steps: 'open it', severity: 'low' });
    });

    it('picks again when a branch default matches the `if` of another rule', async () => {
      setInputsSchema({
        properties: {
          kind: { type: 'string' },
          severity: { type: 'string', default: 'medium' },
        },
        allOf: [
          {
            if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
            then: { properties: { severity: { default: 'low' } } },
          },
          {
            if: { properties: { severity: { const: 'low' } }, required: ['severity'] },
            then: { properties: { priority: { type: 'string', enum: ['p3'], default: 'p3' } } },
            else: { properties: { priority: { type: 'string', enum: ['p1'], default: 'p1' } } },
          },
        ],
      } as JsonModelSchemaType);
      const execution = createWorkflowExecution({ inputs: { kind: 'bug' } });

      expect(await callValidate(execution)).toBe(true);
      expect(execution.context.inputs).toEqual({ kind: 'bug', severity: 'low', priority: 'p3' });
    });

    it('renders an expression in a field that only the active branch declares', async () => {
      setInputsSchema(conditionalSchema);
      const execution = createWorkflowExecution(
        { inputs: { kind: 'bug', steps: '${{ consts.steps }}' } },
        {
          triggeredBy: 'manual',
          workflowDefinition: {
            ...stubWorkflowExecution.workflowDefinition,
            consts: { steps: 'open it' },
          },
        }
      );

      expect(await callValidate(execution)).toBe(true);
      expect(execution.context.inputs).toEqual({ kind: 'bug', steps: 'open it', severity: 'low' });
    });

    it('drops the value of a field that only an inactive branch declares', async () => {
      setInputsSchema(conditionalSchema);
      const execution = createWorkflowExecution({ inputs: { kind: 'idea', steps: 'open it' } });

      expect(await callValidate(execution)).toBe(true);
      expect(execution.context.inputs).toEqual({ kind: 'idea' });
    });
  });

  it('refreshes a failed concurrency-group execution so the next admission does not count it', async () => {
    setInputsSchema({
      properties: {
        name: { type: 'string' },
      },
      required: ['name'],
    });

    const result = await callValidate(
      createWorkflowExecution({ inputs: {} }, { concurrencyGroupKey: 'group-a' })
    );

    expect(result).toBe(false);
    expect(mockRepository.updateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        id: executionId,
        status: ExecutionStatus.FAILED,
      }),
      { refresh: true }
    );
  });

  it('should return false and mark execution as FAILED on type mismatch', async () => {
    setInputsSchema({
      properties: {
        count: { type: 'number' },
      },
      required: ['count'],
    });

    const result = await callValidate(
      createWorkflowExecution({ inputs: { count: 'not-a-number' } })
    );

    expect(result).toBe(false);
    expect(mockRepository.updateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        id: executionId,
        status: ExecutionStatus.FAILED,
      })
    );
  });

  it('should return false on invalid enum value', async () => {
    setInputsSchema({
      properties: {
        severity: { type: 'string', enum: ['low', 'medium', 'high'] },
      },
      required: ['severity'],
    });

    const result = await callValidate(
      createWorkflowExecution({ inputs: { severity: 'critical' } })
    );

    expect(result).toBe(false);
    expect(mockRepository.updateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ExecutionStatus.FAILED,
        error: expect.objectContaining({ type: 'InputValidationError' }),
      })
    );
  });

  it('should return true with valid enum value', async () => {
    setInputsSchema({
      properties: {
        severity: { type: 'string', enum: ['low', 'medium', 'high'] },
      },
      required: ['severity'],
    });

    const result = await callValidate(createWorkflowExecution({ inputs: { severity: 'medium' } }));

    expect(result).toBe(true);
  });

  it('should apply defaults before validation', async () => {
    setInputsSchema({
      properties: {
        name: { type: 'string' },
        greeting: { type: 'string', default: 'hello' },
      },
      required: ['name', 'greeting'],
    });

    const result = await callValidate(createWorkflowExecution({ inputs: { name: 'test' } }));

    expect(result).toBe(true);
  });

  it('should render default input values before validation', async () => {
    setInputsSchema({
      properties: {
        name: { type: 'string', default: '{{ consts.default_name }}' },
      },
      required: ['name'],
    });

    const workflowExecution = createWorkflowExecution(
      { inputs: {} },
      {
        workflowDefinition: {
          ...stubWorkflowExecution.workflowDefinition,
          consts: {
            default_name: 'rendered-name',
          },
        },
      }
    );

    const result = await callValidate(workflowExecution);

    expect(result).toBe(true);
    expect(workflowExecution.context.inputs).toEqual({ name: 'rendered-name' });
    expect(mockRepository.updateWorkflowExecution).toHaveBeenCalledWith({
      id: executionId,
      context: { inputs: { name: 'rendered-name' } },
    });
  });

  it('should persist dynamic default input values once before runtime', async () => {
    setInputsSchema({
      properties: {
        time: { type: 'string', default: '{{ now }}' },
      },
      required: ['time'],
    });

    const workflowExecution = createWorkflowExecution({ inputs: {} });

    const result = await callValidate(workflowExecution);

    const renderedTime = workflowExecution.context.inputs?.time;
    expect(result).toBe(true);
    expect(renderedTime).toEqual(expect.any(String));
    expect(renderedTime).not.toBe('{{ now }}');
    expect(mockRepository.updateWorkflowExecution).toHaveBeenCalledWith({
      id: executionId,
      context: { inputs: { time: renderedTime } },
    });
  });

  it('should render explicit expressions in provided input values before validation', async () => {
    setInputsSchema({
      properties: {
        severity: { type: 'string', enum: ['low', 'medium', 'high'] },
      },
      required: ['severity'],
    });

    const workflowExecution = createWorkflowExecution(
      { inputs: { severity: '${{ consts.default_severity }}' } },
      {
        triggeredBy: 'manual',
        workflowDefinition: {
          ...stubWorkflowExecution.workflowDefinition,
          consts: {
            default_severity: 'high',
          },
        },
      }
    );

    const result = await callValidate(workflowExecution);

    expect(result).toBe(true);
    expect(workflowExecution.context.inputs).toEqual({ severity: 'high' });
    expect(mockRepository.updateWorkflowExecution).toHaveBeenCalledWith({
      id: executionId,
      context: { inputs: { severity: 'high' } },
    });
  });

  describe('provided expression rule', () => {
    const expressionInputs = {
      summary: '${{ consts.api_token }}',
      nested: [{ value: '${{ consts.api_token }}' }],
    };

    const validateWithTriggeredBy = async (triggeredBy: string | undefined) => {
      setInputsSchema({
        properties: {
          summary: { type: 'string' },
          nested: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
      });
      const workflowExecution = createWorkflowExecution(
        { inputs: structuredClone(expressionInputs) },
        {
          triggeredBy,
          workflowDefinition: {
            ...stubWorkflowExecution.workflowDefinition,
            consts: { api_token: 'secret-value' },
          },
        }
      );
      const result = await callValidate(workflowExecution);
      return { result, inputs: workflowExecution.context.inputs };
    };

    it('evaluates a provided expression for a manual run', async () => {
      const { result, inputs } = await validateWithTriggeredBy('manual');

      expect(result).toBe(true);
      expect(inputs).toEqual({ summary: 'secret-value', nested: [{ value: 'secret-value' }] });
    });

    it.each([
      'page',
      'workflow-step',
      'scheduled',
      'alert',
      'agent-builder-hook',
      'cases.caseCreated',
      undefined,
    ])('keeps a provided expression as a literal string for triggeredBy %s', async (source) => {
      const { result, inputs } = await validateWithTriggeredBy(source);

      expect(result).toBe(true);
      expect(inputs).toEqual(expressionInputs);
      expect(mockRepository.updateWorkflowExecution).not.toHaveBeenCalled();
    });

    it('renders author defaults for a child run', async () => {
      setInputsSchema({
        properties: {
          summary: { type: 'string' },
          label: { type: 'string', default: '{{ consts.label }}' },
        },
      });
      const workflowExecution = createWorkflowExecution(
        { inputs: { summary: '${{ consts.label }}' } },
        {
          triggeredBy: 'workflow-step',
          workflowDefinition: {
            ...stubWorkflowExecution.workflowDefinition,
            consts: { label: 'from-author' },
          },
        }
      );

      await callValidate(workflowExecution);

      expect(mockRepository.updateWorkflowExecution).toHaveBeenCalledWith({
        id: executionId,
        context: { inputs: { summary: '${{ consts.label }}', label: 'from-author' } },
      });
    });
  });

  it('should preserve provided values that resemble Liquid templates', async () => {
    setInputsSchema({
      properties: {
        field_syntax_markdown: { type: 'string' },
        parser_error_syntax: { type: 'string' },
        valid_liquid_syntax: { type: 'string' },
      },
      required: ['field_syntax_markdown', 'parser_error_syntax', 'valid_liquid_syntax'],
    });

    const inputs = {
      field_syntax_markdown: 'Malware on {{ host.name SRVWIN07 }}',
      parser_error_syntax: 'Malware on {{ host.name: web-01 }}',
      valid_liquid_syntax: '{{ some.thing }}',
    };
    const workflowExecution = createWorkflowExecution({ inputs });

    const result = await callValidate(workflowExecution);

    expect(result).toBe(true);
    expect(workflowExecution.context.inputs).toEqual(inputs);
    expect(mockRepository.updateWorkflowExecution).not.toHaveBeenCalled();
  });

  it('should preserve nested provided data while rendering explicit expressions', async () => {
    setInputsSchema({
      properties: {
        attack_discoveries: {
          type: 'array',
          items: { type: 'object', additionalProperties: true },
        },
      },
      required: ['attack_discoveries'],
    });

    const workflowExecution = createWorkflowExecution(
      {
        inputs: {
          attack_discoveries: [
            {
              details_markdown: '{{ process.name mimikatz.exe }} on {{ host.name SRVWIN07 }}',
              severity: '${{ consts.default_severity }}',
            },
          ],
        },
      },
      {
        triggeredBy: 'manual',
        workflowDefinition: {
          ...stubWorkflowExecution.workflowDefinition,
          consts: {
            default_severity: 'high',
          },
        },
      }
    );

    const result = await callValidate(workflowExecution);

    expect(result).toBe(true);
    expect(workflowExecution.context.inputs).toEqual({
      attack_discoveries: [
        {
          details_markdown: '{{ process.name mimikatz.exe }} on {{ host.name SRVWIN07 }}',
          severity: 'high',
        },
      ],
    });
  });

  it('should return false and mark execution as FAILED when a default input template is invalid', async () => {
    setInputsSchema({
      properties: {
        name: { type: 'string', default: '{{ consts.default_name | missing_filter }}' },
      },
      required: ['name'],
    });

    const result = await callValidate(
      createWorkflowExecution(
        { inputs: {} },
        {
          workflowDefinition: {
            ...stubWorkflowExecution.workflowDefinition,
            consts: {
              default_name: 'rendered-name',
            },
          },
        }
      )
    );

    expect(result).toBe(false);
    expect(mockRepository.updateWorkflowExecution).toHaveBeenCalledWith({
      id: executionId,
      status: ExecutionStatus.FAILED,
      finishedAt: expect.any(String),
      error: {
        type: 'InputValidationError',
        message: expect.stringContaining('Workflow input validation failed'),
      },
    });
  });

  it('should return false and log error when updateWorkflowExecution fails', async () => {
    mockRepository.updateWorkflowExecution.mockRejectedValueOnce(new Error('ES unavailable'));

    setInputsSchema({
      properties: {
        name: { type: 'string' },
      },
      required: ['name'],
    });

    const result = await callValidate(createWorkflowExecution({ inputs: {} }));

    expect(result).toBe(false);
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.stringContaining(`Failed to mark execution ${executionId} as FAILED`)
    );
  });

  it('should return true when context.inputs is missing', async () => {
    setInputsSchema({
      properties: {
        optionalField: { type: 'string' },
      },
    });

    const result = await callValidate(createWorkflowExecution());

    expect(result).toBe(true);
  });
});

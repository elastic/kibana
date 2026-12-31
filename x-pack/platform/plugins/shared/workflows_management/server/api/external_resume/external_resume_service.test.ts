/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { computeTokenHmac } from '@kbn/crypto';
import {
  ExecutionStatus,
  HITL_TOKEN_EXPIRES_AT_INPUT_FIELD,
  HITL_TOKEN_HASH_INPUT_FIELD,
} from '@kbn/workflows';
import type { EsWorkflowStepExecution } from '@kbn/workflows';
import {
  WorkflowExecutionInvalidStatusError,
  WorkflowResumeNotAppliedError,
} from '@kbn/workflows/common/errors';
import type { WorkflowsExecutionEnginePluginStart } from '@kbn/workflows-execution-engine/server';
import { ExternalResumeError } from './external_resume_error';
import {
  getExternalResumeFormDefinition,
  parseApprovedQueryParam,
  resolveExternalResumeCredentials,
  resumeWorkflowExecutionExternallyViaGet,
  resumeWorkflowExecutionExternallyWithInput,
  submitExternalResumeForm,
} from './external_resume_service';
import type { WorkflowsService } from '../workflows_management_service';

const TOKEN = 'resume-token';
const FUTURE_DATE = '2999-01-01T00:00:00.000Z';
const EXEC_ID = 'exec-1';
const STEP_EXEC_ID = 'step-exec-1';
const TOKEN_HASH = computeTokenHmac(TOKEN, EXEC_ID, STEP_EXEC_ID, FUTURE_DATE);

function createStepExecution(
  overrides: Partial<EsWorkflowStepExecution> = {}
): EsWorkflowStepExecution {
  return {
    id: 'step-exec-1',
    workflowRunId: 'exec-1',
    spaceId: 'default',
    stepId: 'request-input',
    stepType: 'waitForInput',
    status: ExecutionStatus.WAITING_FOR_INPUT,
    input: {
      [HITL_TOKEN_HASH_INPUT_FIELD]: TOKEN_HASH,
      [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: FUTURE_DATE,
      schema: {
        type: 'object',
        properties: {
          severity: { type: 'string', title: 'Severity' },
        },
      },
    },
    ...overrides,
  } as EsWorkflowStepExecution;
}

describe('external resume service', () => {
  const workflowsService = {
    getStepExecution: jest.fn(),
    getWorkflowsExecutionEngine: jest.fn(),
    claimHitlStepForExternalResume: jest.fn(),
    releaseHitlStepClaim: jest.fn().mockResolvedValue(true),
  } as unknown as jest.Mocked<WorkflowsService>;

  beforeEach(() => {
    jest.clearAllMocks();
    workflowsService.getStepExecution.mockResolvedValue(createStepExecution());
    workflowsService.claimHitlStepForExternalResume.mockResolvedValue({
      respondedBy: 'external_resume:step-exec-1',
      respondedAt: '2026-04-29T10:00:00.000Z',
      channel: 'external',
      strippedToken: {
        hash: TOKEN_HASH,
        expiresAt: FUTURE_DATE,
        source: 'state',
        mirroredOnInput: false,
      },
    });
    workflowsService.getWorkflowsExecutionEngine.mockResolvedValue({
      resumeWorkflowExecution: jest.fn().mockResolvedValue({
        resumedBy: 'external_resume:step-exec-1',
      }),
    } as unknown as WorkflowsExecutionEnginePluginStart);
  });

  it.each([true, false])(
    'restores the stripped token only for a known unapplied response (unapplied=%s)',
    async (unapplied) => {
      const engine = await workflowsService.getWorkflowsExecutionEngine();
      const failure = new Error('unavailable');
      jest
        .mocked(engine.resumeWorkflowExecution)
        .mockRejectedValueOnce(
          unapplied ? new WorkflowResumeNotAppliedError('exec-1', failure) : failure
        );
      await expect(
        resumeWorkflowExecutionExternallyWithInput(workflowsService, {
          executionId: 'exec-1',
          stepId: 'step-exec-1',
          spaceId: 'default',
          token: TOKEN,
          input: { severity: 'high' },
        })
      ).rejects.toBe(failure);
      if (unapplied) {
        expect(workflowsService.releaseHitlStepClaim).toHaveBeenCalledWith(
          'step-exec-1',
          expect.objectContaining({ strippedToken: expect.objectContaining({ hash: TOKEN_HASH }) }),
          'default'
        );
      } else {
        expect(workflowsService.releaseHitlStepClaim).not.toHaveBeenCalled();
      }
    }
  );

  it('resumes when the token is stored on step state', async () => {
    workflowsService.getStepExecution.mockResolvedValue(
      createStepExecution({
        input: {
          schema: {
            type: 'object',
            properties: {
              severity: { type: 'string', title: 'Severity' },
            },
          },
        },
        state: {
          [HITL_TOKEN_HASH_INPUT_FIELD]: TOKEN_HASH,
          [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: FUTURE_DATE,
        },
      })
    );

    await resumeWorkflowExecutionExternallyWithInput(workflowsService, {
      executionId: 'exec-1',
      stepId: 'step-exec-1',
      spaceId: 'default',
      token: TOKEN,
      input: { severity: 'high' },
    });

    const engine = await workflowsService.getWorkflowsExecutionEngine();
    expect(engine.resumeWorkflowExecution).toHaveBeenCalledWith(
      'exec-1',
      'default',
      { severity: 'high' },
      undefined,
      { resumedBy: 'external_resume:step-exec-1', stepExecutionId: 'step-exec-1' }
    );
  });

  it('resumes a waiting waitForInput step with validated POST input', async () => {
    await resumeWorkflowExecutionExternallyWithInput(workflowsService, {
      executionId: 'exec-1',
      stepId: 'step-exec-1',
      spaceId: 'default',
      token: TOKEN,
      input: { severity: 'high' },
    });

    expect(workflowsService.getStepExecution).toHaveBeenCalledWith(
      { executionId: 'exec-1', id: 'step-exec-1' },
      'default'
    );
    expect(workflowsService.claimHitlStepForExternalResume).toHaveBeenCalledWith(
      'step-exec-1',
      'exec-1',
      'external_resume:step-exec-1',
      'default'
    );

    const engine = await workflowsService.getWorkflowsExecutionEngine();
    expect(engine.resumeWorkflowExecution).toHaveBeenCalledWith(
      'exec-1',
      'default',
      { severity: 'high' },
      undefined,
      { resumedBy: 'external_resume:step-exec-1', stepExecutionId: 'step-exec-1' }
    );
  });

  it('resumes a waiting waitForApproval step with structured approved input', async () => {
    workflowsService.getStepExecution.mockResolvedValue(
      createStepExecution({
        stepType: 'waitForApproval',
        input: {
          [HITL_TOKEN_HASH_INPUT_FIELD]: TOKEN_HASH,
          [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: FUTURE_DATE,
        },
      })
    );

    await resumeWorkflowExecutionExternallyWithInput(workflowsService, {
      executionId: 'exec-1',
      stepId: 'step-exec-1',
      spaceId: 'default',
      token: TOKEN,
      input: { approved: true },
    });

    const engine = await workflowsService.getWorkflowsExecutionEngine();
    expect(engine.resumeWorkflowExecution).toHaveBeenCalledWith(
      'exec-1',
      'default',
      { approved: true },
      undefined,
      { resumedBy: 'external_resume:step-exec-1', stepExecutionId: 'step-exec-1' }
    );
  });

  it('rejects waitForApproval structured resume without approved boolean', async () => {
    workflowsService.getStepExecution.mockResolvedValue(
      createStepExecution({
        stepType: 'waitForApproval',
        input: {
          [HITL_TOKEN_HASH_INPUT_FIELD]: TOKEN_HASH,
          [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: FUTURE_DATE,
        },
      })
    );

    await expect(
      resumeWorkflowExecutionExternallyWithInput(workflowsService, {
        executionId: 'exec-1',
        stepId: 'step-exec-1',
        spaceId: 'default',
        token: TOKEN,
        input: {},
      })
    ).rejects.toEqual(new ExternalResumeError('approved boolean is required', 400, true));
  });

  it('resumes a waiting waitForApproval step via GET', async () => {
    workflowsService.getStepExecution.mockResolvedValue(
      createStepExecution({
        stepType: 'waitForApproval',
        input: {
          [HITL_TOKEN_HASH_INPUT_FIELD]: TOKEN_HASH,
          [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: FUTURE_DATE,
        },
      })
    );

    await resumeWorkflowExecutionExternallyViaGet(workflowsService, {
      executionId: 'exec-1',
      stepId: 'step-exec-1',
      spaceId: 'default',
      token: TOKEN,
      query: { token: TOKEN, approved: 'true' },
    });

    const engine = await workflowsService.getWorkflowsExecutionEngine();
    expect(engine.resumeWorkflowExecution).toHaveBeenCalledWith(
      'exec-1',
      'default',
      { approved: true },
      undefined,
      { resumedBy: 'external_resume:step-exec-1', stepExecutionId: 'step-exec-1' }
    );
  });

  it('rejects bare waitForInput GET resume with no schema field query params', async () => {
    await expect(
      resumeWorkflowExecutionExternallyViaGet(workflowsService, {
        executionId: 'exec-1',
        stepId: 'step-exec-1',
        spaceId: 'default',
        token: TOKEN,
        query: { token: TOKEN },
      })
    ).rejects.toEqual(
      new ExternalResumeError(
        'Query-param resume requires at least one schema field; use the form link instead.',
        400,
        true
      )
    );

    const engine = await workflowsService.getWorkflowsExecutionEngine();
    expect(engine.resumeWorkflowExecution).not.toHaveBeenCalled();
  });

  it('rejects waitForInput GET resume when required schema fields are missing', async () => {
    workflowsService.getStepExecution.mockResolvedValue(
      createStepExecution({
        input: {
          [HITL_TOKEN_HASH_INPUT_FIELD]: TOKEN_HASH,
          [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: FUTURE_DATE,
          schema: {
            type: 'object',
            properties: {
              severity: { type: 'string' },
            },
            required: ['severity'],
          },
        },
      })
    );

    await expect(
      resumeWorkflowExecutionExternallyViaGet(workflowsService, {
        executionId: 'exec-1',
        stepId: 'step-exec-1',
        spaceId: 'default',
        token: TOKEN,
        query: { token: TOKEN, approved: 'true' },
      })
    ).rejects.toThrow(ExternalResumeError);
  });

  it('resumes a waiting waitForInput step via GET query params', async () => {
    await resumeWorkflowExecutionExternallyViaGet(workflowsService, {
      executionId: 'exec-1',
      stepId: 'step-exec-1',
      spaceId: 'default',
      token: TOKEN,
      query: { token: TOKEN, severity: 'high' },
    });

    const engine = await workflowsService.getWorkflowsExecutionEngine();
    expect(workflowsService.claimHitlStepForExternalResume).toHaveBeenCalledWith(
      'step-exec-1',
      'exec-1',
      'external_resume:step-exec-1',
      'default'
    );
    expect(engine.resumeWorkflowExecution).toHaveBeenCalledWith(
      'exec-1',
      'default',
      { severity: 'high' },
      undefined,
      { resumedBy: 'external_resume:step-exec-1', stepExecutionId: 'step-exec-1' }
    );
  });

  it('preserves repeated query params for array schema fields on GET resume', async () => {
    workflowsService.getStepExecution.mockResolvedValue(
      createStepExecution({
        input: {
          [HITL_TOKEN_HASH_INPUT_FIELD]: TOKEN_HASH,
          [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: FUTURE_DATE,
          schema: {
            type: 'object',
            properties: {
              tactics: {
                type: 'array',
                items: {
                  type: 'string',
                  enum: ['initial_access', 'execution', 'persistence'],
                },
              },
            },
            required: ['tactics'],
          },
        },
      })
    );

    await resumeWorkflowExecutionExternallyViaGet(workflowsService, {
      executionId: 'exec-1',
      stepId: 'step-exec-1',
      spaceId: 'default',
      token: TOKEN,
      query: {
        token: TOKEN,
        tactics: ['initial_access', 'execution'],
      },
    });

    const engine = await workflowsService.getWorkflowsExecutionEngine();
    expect(engine.resumeWorkflowExecution).toHaveBeenCalledWith(
      'exec-1',
      'default',
      { tactics: ['initial_access', 'execution'] },
      undefined,
      { resumedBy: 'external_resume:step-exec-1', stepExecutionId: 'step-exec-1' }
    );
  });

  it('keeps the query params of an active branch field on GET resume', async () => {
    workflowsService.getStepExecution.mockResolvedValue(
      createStepExecution({
        input: {
          [HITL_TOKEN_HASH_INPUT_FIELD]: TOKEN_HASH,
          [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: FUTURE_DATE,
          schema: {
            type: 'object',
            properties: { kind: { type: 'string' } },
            required: ['kind'],
            if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
            then: { properties: { steps: { type: 'string' } }, required: ['steps'] },
          },
        },
      })
    );

    await resumeWorkflowExecutionExternallyViaGet(workflowsService, {
      executionId: 'exec-1',
      stepId: 'step-exec-1',
      spaceId: 'default',
      token: TOKEN,
      query: { token: TOKEN, kind: 'bug', steps: 'open it' },
    });

    const engine = await workflowsService.getWorkflowsExecutionEngine();
    expect(engine.resumeWorkflowExecution).toHaveBeenCalledWith(
      'exec-1',
      'default',
      { kind: 'bug', steps: 'open it' },
      undefined,
      { resumedBy: 'external_resume:step-exec-1', stepExecutionId: 'step-exec-1' }
    );
  });

  it('ignores non-schema query params on waitForInput GET resume', async () => {
    await resumeWorkflowExecutionExternallyViaGet(workflowsService, {
      executionId: 'exec-1',
      stepId: 'step-exec-1',
      spaceId: 'default',
      token: TOKEN,
      query: {
        token: TOKEN,
        severity: 'high',
        approved: 'true',
        injected: 'value',
      },
    });

    const engine = await workflowsService.getWorkflowsExecutionEngine();
    expect(engine.resumeWorkflowExecution).toHaveBeenCalledWith(
      'exec-1',
      'default',
      { severity: 'high' },
      undefined,
      { resumedBy: 'external_resume:step-exec-1', stepExecutionId: 'step-exec-1' }
    );
  });

  it('rejects an invalid token', async () => {
    await expect(
      resumeWorkflowExecutionExternallyWithInput(workflowsService, {
        executionId: 'exec-1',
        stepId: 'step-exec-1',
        spaceId: 'default',
        token: 'wrong-token',
        input: { severity: 'high' },
      })
    ).rejects.toEqual(new ExternalResumeError('Invalid resume token', 401));
  });

  it('rejects an expired token', async () => {
    const expiredDate = '2020-01-01T00:00:00.000Z';
    const expiredHash = computeTokenHmac(TOKEN, EXEC_ID, STEP_EXEC_ID, expiredDate);
    workflowsService.getStepExecution.mockResolvedValue(
      createStepExecution({
        input: {
          [HITL_TOKEN_HASH_INPUT_FIELD]: expiredHash,
          [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: expiredDate,
        },
      })
    );

    await expect(
      resumeWorkflowExecutionExternallyWithInput(workflowsService, {
        executionId: EXEC_ID,
        stepId: STEP_EXEC_ID,
        spaceId: 'default',
        token: TOKEN,
        input: { severity: 'high' },
      })
    ).rejects.toEqual(new ExternalResumeError('Link expired or already used', 401));
  });

  it('rejects when the waiting step was already claimed', async () => {
    workflowsService.claimHitlStepForExternalResume.mockResolvedValue(null);

    await expect(
      resumeWorkflowExecutionExternallyWithInput(workflowsService, {
        executionId: 'exec-1',
        stepId: 'step-exec-1',
        spaceId: 'default',
        token: TOKEN,
        input: { severity: 'high' },
      })
    ).rejects.toEqual(
      new ExternalResumeError('This workflow response link is no longer valid', 409)
    );

    const engine = await workflowsService.getWorkflowsExecutionEngine();
    expect(engine.resumeWorkflowExecution).not.toHaveBeenCalled();
  });

  it('maps engine invalid-status errors to ExternalResumeError', async () => {
    workflowsService.getWorkflowsExecutionEngine.mockResolvedValue({
      resumeWorkflowExecution: jest
        .fn()
        .mockRejectedValue(
          new WorkflowExecutionInvalidStatusError('exec-1', 'running', 'waiting_for_input')
        ),
    } as unknown as WorkflowsExecutionEnginePluginStart);

    await expect(
      resumeWorkflowExecutionExternallyWithInput(workflowsService, {
        executionId: 'exec-1',
        stepId: 'step-exec-1',
        spaceId: 'default',
        token: TOKEN,
        input: { severity: 'high' },
      })
    ).rejects.toEqual(
      new ExternalResumeError('Workflow execution is not waiting for external input', 409)
    );
  });
});

describe('external resume form', () => {
  const resumeWorkflowExecution = jest.fn();
  const workflowsService = {
    getStepExecution: jest.fn(),
    getWorkflowsExecutionEngine: jest.fn(),
    claimHitlStepForExternalResume: jest.fn(),
  } as unknown as jest.Mocked<WorkflowsService>;
  const formRequest = {
    executionId: EXEC_ID,
    stepId: STEP_EXEC_ID,
    spaceId: 'default',
    token: TOKEN,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    workflowsService.getStepExecution.mockResolvedValue(
      createStepExecution({
        input: {
          [HITL_TOKEN_HASH_INPUT_FIELD]: TOKEN_HASH,
          [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: FUTURE_DATE,
          message: 'Please respond',
          schema: {
            type: 'object',
            properties: {
              severity: { type: 'string', title: 'Severity', minLength: 3 },
              apiKey: { type: 'string', format: 'password', default: 'fallback' },
            },
            required: ['severity', 'apiKey'],
          },
        },
      })
    );
    workflowsService.claimHitlStepForExternalResume.mockResolvedValue({
      respondedBy: 'external_resume:step-exec-1',
      respondedAt: '2026-04-29T10:00:00.000Z',
      channel: 'external',
    } as Awaited<ReturnType<WorkflowsService['claimHitlStepForExternalResume']>>);
    resumeWorkflowExecution.mockResolvedValue({ resumedBy: 'external_resume:step-exec-1' });
    workflowsService.getWorkflowsExecutionEngine.mockResolvedValue({
      resumeWorkflowExecution,
    } as unknown as WorkflowsExecutionEnginePluginStart);
  });

  describe('getExternalResumeFormDefinition', () => {
    it('returns the message and the inputs without a password default', async () => {
      const definition = await getExternalResumeFormDefinition(workflowsService, formRequest);

      expect(definition).toEqual({
        title: 'Submit your response',
        description: 'Please respond',
        inputs: {
          type: 'object',
          properties: {
            severity: { type: 'string', title: 'Severity', minLength: 3 },
            apiKey: { type: 'string', format: 'password' },
          },
          // The run still applies the removed default, so the field may stay empty.
          required: ['severity'],
        },
      });
    });

    it('forwards a valid ui mapping and leaves out an invalid one', async () => {
      const stepWithUi = (ui: Record<string, Record<string, string>>) =>
        createStepExecution({
          input: {
            [HITL_TOKEN_HASH_INPUT_FIELD]: TOKEN_HASH,
            [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: FUTURE_DATE,
            schema: { type: 'object', properties: { reason: { type: 'string' } } },
            ui,
          },
        });
      const ui = { reason: { 'ui:widget': 'textarea', 'ui:placeholder': 'Why?' } };

      workflowsService.getStepExecution.mockResolvedValueOnce(stepWithUi(ui));
      expect(await getExternalResumeFormDefinition(workflowsService, formRequest)).toMatchObject({
        ui,
      });

      workflowsService.getStepExecution.mockResolvedValueOnce(
        stepWithUi({ reason: { 'ui:widget': 'custom' } })
      );
      expect(
        await getExternalResumeFormDefinition(workflowsService, formRequest)
      ).not.toHaveProperty('ui');
    });

    it('never returns the token hash or its expiry', async () => {
      const definition = await getExternalResumeFormDefinition(workflowsService, formRequest);

      expect(JSON.stringify(definition)).not.toContain(TOKEN_HASH);
      expect(JSON.stringify(definition)).not.toContain(FUTURE_DATE);
    });

    it('rejects a wrong token', async () => {
      await expect(
        getExternalResumeFormDefinition(workflowsService, { ...formRequest, token: 'wrong' })
      ).rejects.toEqual(new ExternalResumeError('Invalid resume token', 401));
    });

    it('rejects an approval step, which has no form', async () => {
      workflowsService.getStepExecution.mockResolvedValue(
        createStepExecution({ stepType: 'waitForApproval' })
      );

      await expect(getExternalResumeFormDefinition(workflowsService, formRequest)).rejects.toEqual(
        new ExternalResumeError(
          'This workflow step does not expose an external input form',
          400,
          true
        )
      );
    });
  });

  describe('submitExternalResumeForm', () => {
    it('returns one issue per invalid field and resumes nothing', async () => {
      const result = await submitExternalResumeForm(workflowsService, {
        ...formRequest,
        values: { severity: 'hi' },
      });

      expect(result).toEqual({
        status: 'invalid',
        // The password default still applies to a missing value.
        issues: [{ path: ['severity'], message: expect.any(String) }],
      });
      expect(workflowsService.claimHitlStepForExternalResume).not.toHaveBeenCalled();
      expect(resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('rejects a value over the size limits and resumes nothing', async () => {
      const result = await submitExternalResumeForm(workflowsService, {
        ...formRequest,
        values: { severity: 'x'.repeat(10_001) },
      });

      expect(result).toEqual({
        status: 'invalid',
        issues: [{ path: ['severity'], message: expect.stringContaining('too long') }],
      });
      expect(resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('resumes with the valid values and drops undeclared fields', async () => {
      const result = await submitExternalResumeForm(workflowsService, {
        ...formRequest,
        values: { severity: 'high', apiKey: 'secret', extra: 'dropped' },
      });

      expect(result).toEqual({
        status: 'submitted',
        resumed: { resumedBy: 'external_resume:step-exec-1' },
      });
      expect(resumeWorkflowExecution).toHaveBeenCalledWith(
        EXEC_ID,
        'default',
        { severity: 'high', apiKey: 'secret' },
        undefined,
        { resumedBy: 'external_resume:step-exec-1', stepExecutionId: 'step-exec-1' }
      );
    });

    it('rejects a link that another response already used', async () => {
      workflowsService.claimHitlStepForExternalResume.mockResolvedValue(undefined as never);

      await expect(
        submitExternalResumeForm(workflowsService, {
          ...formRequest,
          values: { severity: 'high', apiKey: 'secret' },
        })
      ).rejects.toEqual(
        new ExternalResumeError('This workflow response link is no longer valid', 409)
      );
      expect(resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('checks the token before it validates the values', async () => {
      await expect(
        submitExternalResumeForm(workflowsService, { ...formRequest, token: 'wrong', values: {} })
      ).rejects.toEqual(new ExternalResumeError('Invalid resume token', 401));
    });
  });
});

describe('resolveExternalResumeCredentials', () => {
  it('returns the token query parameter', () => {
    expect(resolveExternalResumeCredentials({ token: 'token-1' })).toEqual({ token: 'token-1' });
  });

  it('rejects requests with no token', () => {
    expect(() => resolveExternalResumeCredentials({})).toThrow(
      new ExternalResumeError('token query parameter is required', 401)
    );
  });
});

describe('parseApprovedQueryParam', () => {
  it('parses boolean and string values', () => {
    expect(parseApprovedQueryParam(true)).toBe(true);
    expect(parseApprovedQueryParam('true')).toBe(true);
    expect(parseApprovedQueryParam(false)).toBe(false);
    expect(parseApprovedQueryParam('false')).toBe(false);
  });

  it('rejects invalid values', () => {
    expect(() => parseApprovedQueryParam('maybe')).toThrow(
      new ExternalResumeError('approved query parameter must be true or false', 400, true)
    );
  });
});

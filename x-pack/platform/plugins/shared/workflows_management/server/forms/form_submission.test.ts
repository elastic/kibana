/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InboundRateLimitDecision } from '@kbn/inbound-rate-limiter';
import type { FormTrigger } from '@kbn/workflows';
import { FORM_INPUT_REQUIRED_MESSAGE } from '@kbn/workflows/spec/lib/form_inputs';
import {
  FORM_NOT_FOUND_HTML,
  FORM_RATE_LIMITED_HTML,
  getFormDefinition,
  getFormShell,
  submitForm,
  toFormDefinition,
} from './form_submission';
import type { FormSubmissionDeps } from './form_submission';
import { FORM_VALUE_MAX_STRING_LENGTH } from './form_value_bounds';
import type { ResolveWorkflowFormResult } from '../lib/resolve_workflow_form';
import type { WorkflowProperties } from '../storage/workflow_storage';

const request = { spaceId: 'default', formObjectId: 'form-object-1', secret: 'the-secret' };
const ref = { workflowId: 'wf-1', formId: 'default', spaceId: 'default' };

const trigger = {
  type: 'form',
  id: 'default',
  title: 'Report a bug',
  description: 'Tell us what broke',
  inputs: {
    type: 'object',
    properties: {
      summary: { type: 'string', minLength: 3 },
      count: { type: 'number' },
      kind: { type: 'string', enum: ['ui', 'api'] },
    },
    required: ['summary'],
  },
  ui: { summary: { 'ui:widget': 'textarea' } },
} as unknown as FormTrigger;

const workflow = {
  name: 'Bug intake',
  enabled: true,
  definition: {
    triggers: [trigger, { type: 'manual' }],
    steps: [{ name: 'secret-step', type: 'console', with: { message: 'internal' } }],
  },
  yaml: 'name: Bug intake',
} as unknown as WorkflowProperties;

const missingForm = () => ({
  resolveWorkflowForm: jest.fn(async () => ({ reason: 'secret_mismatch' as const })),
});

const setup = (overrides: Partial<FormSubmissionDeps> = {}) => ({
  areFormsEnabled: jest.fn(async () => true),
  resolveWorkflowForm: jest.fn(async (): Promise<ResolveWorkflowFormResult> => ({ workflow, ref })),
  executeWorkflowAsServiceAccount: jest.fn(async () => ({ workflowExecutionId: 'exec-1' })),
  consumeSubmitBudget: jest.fn((): InboundRateLimitDecision => ({ allowed: true })),
  ...overrides,
});

describe('getFormShell', () => {
  it('serves the shell when the secret matches', async () => {
    await expect(getFormShell(setup(), request)).resolves.toEqual({
      status: 'shell',
      outcome: 'served',
      ref,
    });
  });

  it('returns the 404 when the form does not resolve', async () => {
    await expect(getFormShell(setup(missingForm()), request)).resolves.toEqual(
      expect.objectContaining({ status: 'not_found', outcome: 'not_found' })
    );
  });

  it('returns the 404 without a lookup when the kill switch is off', async () => {
    const deps = setup({ areFormsEnabled: jest.fn(async () => false) });

    await expect(getFormShell(deps, request)).resolves.toEqual(
      expect.objectContaining({ status: 'not_found', reason: 'forms_disabled' })
    );
    expect(deps.resolveWorkflowForm).not.toHaveBeenCalled();
  });
});

describe('form reads', () => {
  it('never spend the submit budget', async () => {
    const deps = setup({
      consumeSubmitBudget: jest.fn(() => ({ allowed: false, retryAfterSeconds: 12 })),
    });

    expect((await getFormShell(deps, request)).status).toBe('shell');
    expect((await getFormDefinition(deps, request)).status).toBe('definition');
    expect(deps.consumeSubmitBudget).not.toHaveBeenCalled();
  });
});

describe('getFormDefinition', () => {
  it('returns only the title, description, inputs, and ui of the form trigger', async () => {
    const result = await getFormDefinition(setup(), request);

    expect(result).toEqual({
      status: 'definition',
      outcome: 'served',
      definition: {
        title: 'Report a bug',
        description: 'Tell us what broke',
        inputs: trigger.inputs,
        ui: trigger.ui,
      },
      ref,
    });
    // Never the steps, the YAML, or the other triggers.
    expect(JSON.stringify(result)).not.toContain('secret-step');
    expect(JSON.stringify(result)).not.toContain('manual');
  });

  it('returns the 404 when the form does not resolve', async () => {
    await expect(getFormDefinition(setup(missingForm()), request)).resolves.toEqual(
      expect.objectContaining({ status: 'not_found' })
    );
  });
});

describe('toFormDefinition', () => {
  it('never sends a password default, at any depth', () => {
    const definition = toFormDefinition({
      type: 'form',
      id: 'default',
      title: 'Token',
      inputs: {
        type: 'object',
        properties: {
          token: { type: 'string', format: 'password', default: 'server-secret' },
          default: { type: 'string', format: 'password', default: 'named-default' },
          name: { type: 'string', default: 'Ada' },
          creds: {
            type: 'array',
            items: {
              type: 'object',
              properties: { pin: { type: 'string', format: 'password', default: '1234' } },
            },
          },
        },
      },
    } as FormTrigger);

    const json = JSON.stringify(definition);
    expect(json).not.toContain('server-secret');
    expect(json).not.toContain('named-default');
    expect(json).not.toContain('1234');
    expect(definition.inputs?.properties?.name).toEqual({ type: 'string', default: 'Ada' });
  });

  it('never sends a parent default that holds a password value, or a nullable password default', () => {
    const definition = toFormDefinition({
      type: 'form',
      id: 'default',
      title: 'Token',
      inputs: {
        type: 'object',
        properties: {
          auth: {
            type: 'object',
            properties: { token: { type: 'string', format: 'password' } },
            default: { token: 'object-secret' },
          },
          pins: {
            type: 'array',
            items: { type: 'string', format: 'password' },
            default: ['array-secret'],
          },
          optional: { type: ['string', 'null'], format: 'password', default: 'nullable-secret' },
          plain: {
            type: 'object',
            properties: { name: { type: 'string' } },
            default: { name: 'Ada' },
          },
        },
        required: ['auth', 'plain'],
      },
    } as FormTrigger);

    const json = JSON.stringify(definition);
    expect(json).not.toContain('object-secret');
    expect(json).not.toContain('array-secret');
    expect(json).not.toContain('nullable-secret');
    expect(definition.inputs?.properties?.plain).toEqual(
      expect.objectContaining({ default: { name: 'Ada' } })
    );
    expect(definition.inputs?.required).toEqual(['plain']);
  });

  it('follows a ref for a password default and its required entry', () => {
    const definition = toFormDefinition({
      type: 'form',
      id: 'default',
      title: 'Token',
      inputs: {
        type: 'object',
        $defs: { p: { type: 'string', format: 'password', default: 'kek' } },
        properties: { pass: { $ref: '#/$defs/p' }, name: { type: 'string' } },
        required: ['pass', 'name'],
      },
    } as unknown as FormTrigger);

    expect(JSON.stringify(definition)).not.toContain('kek');
    expect(definition.inputs?.required).toEqual(['name']);
  });

  it('drops a password default that sits next to a ref', () => {
    const definition = toFormDefinition({
      type: 'form',
      id: 'default',
      title: 'Token',
      inputs: {
        type: 'object',
        $defs: { secret: { type: 'string', format: 'password' }, text: { type: 'string' } },
        properties: {
          a: { $ref: '#/$defs/secret', default: 'hunter2' },
          b: { $ref: '#/$defs/text', format: 'password', default: 'hunter3' },
        },
      },
    } as unknown as FormTrigger);

    const json = JSON.stringify(definition);
    expect(json).not.toContain('hunter2');
    expect(json).not.toContain('hunter3');
  });

  it('drops a default next to an escaped ref or a ref that does not resolve', () => {
    const definition = toFormDefinition({
      type: 'form',
      id: 'default',
      title: 'Token',
      inputs: {
        type: 'object',
        $defs: { 'pass/word': { type: 'string', format: 'password' } },
        properties: {
          a: { $ref: '#/$defs/pass~1word', default: 'hunter2' },
          b: { $ref: '#/$defs/missing', default: 'hunter3' },
        },
      },
    } as unknown as FormTrigger);

    const json = JSON.stringify(definition);
    expect(json).not.toContain('hunter2');
    expect(json).not.toContain('hunter3');
  });

  it('keeps data in defaults as it is, and makes a defaulted password optional', () => {
    const schemaDoc = { type: 'string', format: 'password', default: 'data' };
    const definition = toFormDefinition({
      type: 'form',
      id: 'default',
      title: 'Token',
      inputs: {
        type: 'object',
        properties: {
          doc: { type: 'object', additionalProperties: true, default: schemaDoc },
          token: { type: 'string', format: 'password', default: 'server-secret' },
          pin: { type: 'string', format: 'password' },
        },
        required: ['token', 'pin'],
      },
    } as FormTrigger);

    expect(definition.inputs?.properties?.doc).toHaveProperty('default', schemaDoc);
    expect(definition.inputs?.required).toEqual(['pin']);
  });

  it('never sends a password default that an `if`/`then`/`else` rule holds or sets', () => {
    const definition = toFormDefinition({
      type: 'form',
      id: 'default',
      title: 'Token',
      inputs: {
        type: 'object',
        properties: {
          kind: { type: 'string' },
          token: { type: 'string', default: 'root-secret' },
          key: { type: 'string', format: 'password' },
          name: { type: 'string', default: 'Ada' },
        },
        required: ['token'],
        allOf: [
          {
            if: { properties: { kind: { const: 'api' } }, required: ['kind'] },
            then: {
              properties: { pin: { type: 'string', format: 'password', default: 'branch-secret' } },
            },
            else: {
              properties: { token: { format: 'password' }, key: { default: 'else-secret' } },
            },
          },
        ],
      },
    } as unknown as FormTrigger);

    const json = JSON.stringify(definition);
    expect(json).not.toContain('branch-secret');
    expect(json).not.toContain('root-secret');
    expect(json).not.toContain('else-secret');
    expect(definition.inputs?.properties?.name).toEqual({ type: 'string', default: 'Ada' });
    expect(definition.inputs?.required).toEqual([]);
  });

  it('never sends a nested or referenced default of a field that a branch makes a password', () => {
    const definition = toFormDefinition({
      type: 'form',
      id: 'default',
      title: 'Token',
      inputs: {
        type: 'object',
        definitions: { Key: { type: 'string', default: 'ref-secret' } },
        properties: {
          kind: { type: 'string' },
          config: {
            type: 'object',
            properties: { token: { type: 'string', default: 'nested-secret' } },
          },
          key: { $ref: '#/definitions/Key' },
        },
        if: { properties: { kind: { const: 'api' } }, required: ['kind'] },
        then: {
          properties: {
            config: { properties: { token: { format: 'password' } } },
            key: { format: 'password' },
          },
        },
      },
    } as unknown as FormTrigger);

    const json = JSON.stringify(definition);
    expect(json).not.toContain('nested-secret');
    expect(json).not.toContain('ref-secret');
  });

  it('makes a required password optional when a branch gives its default', () => {
    const definition = toFormDefinition({
      type: 'form',
      id: 'default',
      title: 'Token',
      inputs: {
        type: 'object',
        properties: { kind: { type: 'string' }, pin: { type: 'string', format: 'password' } },
        required: ['pin'],
        if: { properties: { kind: { const: 'api' } }, required: ['kind'] },
        then: { properties: { pin: { format: 'password', default: 'branch-secret' } } },
      },
    } as unknown as FormTrigger);

    expect(JSON.stringify(definition)).not.toContain('branch-secret');
    expect(definition.inputs?.required).toEqual([]);
  });

  it('removes a nested `required` key whose default a branch password hides', () => {
    const definition = toFormDefinition({
      type: 'form',
      id: 'default',
      title: 'Token',
      inputs: {
        type: 'object',
        properties: {
          kind: { type: 'string' },
          config: {
            type: 'object',
            properties: { token: { type: 'string', default: 'nested-secret' } },
            required: ['token'],
          },
        },
        if: { properties: { kind: { const: 'api' } }, required: ['kind'] },
        then: { properties: { config: { properties: { token: { format: 'password' } } } } },
      },
    } as unknown as FormTrigger);

    expect(JSON.stringify(definition)).not.toContain('nested-secret');
    expect(definition.inputs?.properties?.config).toHaveProperty('required', []);
  });

  it('visits shared definitions once', () => {
    // Each level refers to the one before it twice: a walk per path would take 2^40 steps.
    const definitions: Record<string, unknown> = { L0: { type: 'string', default: 'leaf' } };
    for (let i = 1; i <= 40; i++) {
      definitions[`L${i}`] = {
        type: 'object',
        properties: {
          a: { $ref: `#/definitions/L${i - 1}` },
          b: { $ref: `#/definitions/L${i - 1}` },
        },
      };
    }
    const definition = toFormDefinition({
      type: 'form',
      id: 'default',
      title: 'Token',
      inputs: {
        type: 'object',
        definitions,
        properties: { kind: { type: 'string' }, deep: { $ref: '#/definitions/L40' } },
        if: { properties: { kind: { const: 'api' } }, required: ['kind'] },
        then: { properties: { deep: { format: 'password' } } },
      },
    } as unknown as FormTrigger);

    expect(JSON.stringify(definition)).not.toContain('leaf');
  });

  it('leaves out the optional keys the trigger does not set', () => {
    expect(toFormDefinition({ type: 'form', id: 'default', title: 'Only a title' })).toEqual({
      title: 'Only a title',
    });
  });
});

describe('submitForm', () => {
  it('runs the workflow with the values as form.inputs', async () => {
    const deps = setup();

    const result = await submitForm(deps, request, { summary: 'Login fails', count: 2 });

    expect(result).toEqual({
      status: 'submitted',
      outcome: 'submitted',
      executionId: 'exec-1',
      ref,
    });
    expect(deps.executeWorkflowAsServiceAccount).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'wf-1', name: 'Bug intake' }),
      {
        spaceId: 'default',
        inputs: {},
        form: { inputs: { summary: 'Login fails', count: 2 } },
        triggeredBy: 'form',
        metadata: { formId: 'default' },
      }
    );
  });

  it('drops the values of unknown fields', async () => {
    const deps = setup();

    await submitForm(deps, request, { summary: 'Login fails', kind: 'ui', injected: 'x' });

    expect(deps.executeWorkflowAsServiceAccount).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ form: { inputs: { summary: 'Login fails', kind: 'ui' } } })
    );
  });

  it('returns every field issue and starts no run on invalid input', async () => {
    const deps = setup();

    const result = await submitForm(deps, request, { summary: 'ab', count: 'many' });

    expect(result).toEqual(
      expect.objectContaining({
        status: 'invalid',
        issues: [
          expect.objectContaining({ path: ['summary'] }),
          expect.objectContaining({ path: ['count'] }),
        ],
      })
    );
    expect(deps.executeWorkflowAsServiceAccount).not.toHaveBeenCalled();
  });

  it('rejects a value over the limits that any form allows, and starts no run', async () => {
    const deps = setup();

    const result = await submitForm(deps, request, {
      summary: 'x'.repeat(FORM_VALUE_MAX_STRING_LENGTH + 1),
    });

    expect(result).toEqual(
      expect.objectContaining({
        status: 'invalid',
        issues: [{ path: ['summary'], message: expect.stringContaining('too long') }],
      })
    );
    expect(deps.consumeSubmitBudget).toHaveBeenCalledWith(ref);
    expect(deps.executeWorkflowAsServiceAccount).not.toHaveBeenCalled();
  });

  it('keeps a field named like an object method', async () => {
    const result = await submitForm(
      setup({
        resolveWorkflowForm: jest.fn(async () => ({
          workflow: {
            ...workflow,
            definition: {
              triggers: [
                {
                  ...trigger,
                  inputs: {
                    type: 'object',
                    properties: { toString: { type: 'string', minLength: 3 } },
                    required: ['toString'],
                  },
                },
              ],
            },
          } as unknown as WorkflowProperties,
          ref,
        })),
      }),
      request,
      {}
    );

    expect(result).toEqual(
      expect.objectContaining({
        issues: [{ path: ['toString'], message: FORM_INPUT_REQUIRED_MESSAGE }],
      })
    );
  });

  it.each([
    ['the form does not resolve', missingForm()],
    ['the kill switch is off', { areFormsEnabled: jest.fn(async () => false) }],
  ])('returns the 404 and starts no run when %s', async (_, overrides) => {
    const deps = setup(overrides);

    const result = await submitForm(deps, request, { summary: 'Login fails' });

    expect(result).toEqual(expect.objectContaining({ status: 'not_found', outcome: 'not_found' }));
    expect(deps.executeWorkflowAsServiceAccount).not.toHaveBeenCalled();
  });

  it('returns the 429 with the retry delay and starts no run when the submit budget is spent', async () => {
    const deps = setup({
      consumeSubmitBudget: jest.fn(() => ({ allowed: false, retryAfterSeconds: 5 })),
    });

    await expect(submitForm(deps, request, { summary: 'Login fails' })).resolves.toEqual({
      status: 'rate_limited',
      outcome: 'rate_limited',
      reason: 'submit_rate_limited',
      retryAfterSeconds: 5,
      ref,
    });
    expect(deps.executeWorkflowAsServiceAccount).not.toHaveBeenCalled();
  });

  it('spends the submit budget only once the secret matched, also for an invalid form', async () => {
    const mismatch = setup(missingForm());
    await submitForm(mismatch, request, { summary: 'Login fails' });
    expect(mismatch.consumeSubmitBudget).not.toHaveBeenCalled();

    const invalid = setup();
    expect((await submitForm(invalid, request, { summary: 'x' })).status).toBe('invalid');
    expect(invalid.consumeSubmitBudget).toHaveBeenCalledWith(ref);
  });

  it('returns the 404 with the form when the run fails to start', async () => {
    const error = new Error('mint failed');
    const deps = setup({ executeWorkflowAsServiceAccount: jest.fn().mockRejectedValue(error) });

    const result = await submitForm(deps, request, { summary: 'Login fails' });

    expect(result).toEqual({
      status: 'not_found',
      outcome: 'error',
      reason: 'run_failed',
      error,
      ref,
    });
  });

  it('names the form in a miss only once the secret matched', async () => {
    const mismatch = await submitForm(setup(missingForm()), request, {});
    expect(mismatch.ref).toBeUndefined();

    const offline = setup({
      resolveWorkflowForm: jest.fn(async () => ({ reason: 'form_offline' as const, ref })),
    });
    expect((await submitForm(offline, request, {})).ref).toEqual(ref);
  });
});

describe('FORM_NOT_FOUND_HTML', () => {
  it('keeps the form URL out of the referrer', () => {
    // The URL holds the secret, so no request from the form may send it as a referrer.
    expect(FORM_NOT_FOUND_HTML).toContain('<meta name="referrer" content="no-referrer" />');
  });
});

describe('FORM_RATE_LIMITED_HTML', () => {
  it('names the limit and keeps the form URL out of the referrer', () => {
    expect(FORM_RATE_LIMITED_HTML).toContain('Too many requests');
    expect(FORM_RATE_LIMITED_HTML).toContain('<meta name="referrer" content="no-referrer" />');
  });
});

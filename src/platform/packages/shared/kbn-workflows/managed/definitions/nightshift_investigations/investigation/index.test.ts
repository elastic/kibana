/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { NIGHTSHIFT_INVESTIGATION_WORKFLOW } from '.';
import { createWorkflowLiquidEngine } from '../../../../common/utils/create_workflow_liquid_engine/create_workflow_liquid_engine';
import { buildFieldsZodValidator } from '../../../../spec/lib/build_fields_zod_validator';
import { getInputsFromDefinition } from '../../../../spec/lib/field_conversion';
import { WorkflowSchema } from '../../../../spec/schema';
import {
  NIGHTSHIFT_ONLINE_EVALS_WORKFLOW,
  NIGHTSHIFT_ONLINE_EVALS_WORKFLOW_ID,
} from '../online_evals';

interface WorkflowStep {
  name: string;
  type?: string;
  if?: string;
  'plugin-id'?: string;
  'product-solution'?: string;
  'product-feature'?: string;
  'connector-id'?: string;
  'connector-id-by-feature'?: string;
  with?: Record<string, unknown> & {
    method?: string;
    path?: string;
    message?: string;
    attachments?: string;
    body?: Record<string, unknown>;
  };
  'on-failure'?: unknown;
  steps?: WorkflowStep[];
  else?: WorkflowStep[];
}

const investigation = parse(NIGHTSHIFT_INVESTIGATION_WORKFLOW.yaml) as {
  name: string;
  triggers: Array<{
    inputs: { properties: Record<string, { type: string; maxLength?: number }> };
  }>;
  steps: WorkflowStep[];
};

const requireStep = (name: string): WorkflowStep => {
  const step = investigation.steps.find((candidate) => candidate.name === name);
  if (!step) throw new Error(`Expected workflow step ${name}`);
  return step;
};

const collectStepsByType = (steps: WorkflowStep[], type: string): WorkflowStep[] => {
  const matches: WorkflowStep[] = [];
  for (const step of steps) {
    if (step.type === type) matches.push(step);
    for (const nested of [step.steps, step.else]) {
      if (Array.isArray(nested)) {
        matches.push(...collectStepsByType(nested, type));
      }
    }
  }
  return matches;
};

const workflow = parse(NIGHTSHIFT_INVESTIGATION_WORKFLOW.yaml) as {
  settings: { concurrency: { key: string; strategy: string; max: number } };
  triggers: Array<{ inputs: { properties: Record<string, unknown>; required: string[] } }>;
};

describe('Nightshift investigation workflow', () => {
  it('records the investigation through the agent tools rather than persist steps', () => {
    expect(NIGHTSHIFT_INVESTIGATION_WORKFLOW.id).toBe('system-nightshift-investigation');
    expect(NIGHTSHIFT_INVESTIGATION_WORKFLOW.version).toBe(7);
    expect(investigation.name).toBe('Nightshift Investigation');
    expect(investigation.steps.map((step) => step.name)).toEqual([
      'resolve_model',
      'ensure_investigation_agent',
      'persist_investigation_started',
      'emit_investigation_started',
      'notify_started',
      'investigate',
      'emit_investigation_completed',
      'notify_completed',
      'classify_for_online_evals',
      'start_online_evals',
      'track_alert_outcome',
    ]);
  });

  describe('trigger context attachment', () => {
    const { message, attachments } = requireStep('investigate').with ?? {};
    const engine = createWorkflowLiquidEngine();
    const renderAttachments = (inputs: Record<string, unknown>): unknown =>
      engine.evalValueSync((attachments ?? '').trim().slice(3, -2).trim(), { inputs });

    it('keeps the context out of the message', () => {
      expect(message).toBe('{{ inputs.message }}');
      expect(NIGHTSHIFT_INVESTIGATION_WORKFLOW.yaml).not.toContain('Additional context');
    });

    it.each([
      ['a manual investigation', { source: 'manual', manual_id: 'm1', entry_point: 'ui' }],
      ['a user follow-up', { source: 'slack', is_follow_up: true, summary: 'He said "hi"\n' }],
    ])('attaches the context as a text attachment on %s', (_case, context) => {
      const [attachment, ...rest] = renderAttachments({ message: 'Why?', context }) as Array<{
        id: string;
        type: string;
        data: { content: string };
      }>;
      expect(rest).toEqual([]);
      expect(attachment).toMatchObject({
        id: 'investigation_context',
        type: 'text',
        description: 'Investigation context',
      });
      expect(attachment).not.toHaveProperty('hidden');
      expect(JSON.parse(attachment.data.content)).toEqual(context);
    });

    it.each([
      ['an alert', { source: 'alert', alerts: [{ rule_type_id: 'apm' }] }],
      ['an empty context', {}],
      ['no context', undefined],
    ])('attaches nothing for %s', (_case, context) => {
      expect(renderAttachments({ message: 'Why?', context })).toEqual([]);
    });
  });

  it('resolves the requested model before persistence and passes it to the agent', () => {
    expect(investigation.triggers[0].inputs.properties.connector_id).toEqual(
      expect.objectContaining({ type: 'string', maxLength: 500 })
    );
    expect(investigation.steps[0]).toMatchObject({
      name: 'resolve_model',
      type: 'nightshift.resolveModel',
      with: {
        step: 'investigation',
        connector_id: '{{ inputs.connector_id }}',
      },
    });
    expect(requireStep('resolve_model')).toBe(investigation.steps[0]);
    expect(requireStep('investigate')['connector-id']).toBe(
      '{{ steps.resolve_model.output.connector_id }}'
    );
    expect(requireStep('investigate')['connector-id-by-feature']).toBeUndefined();
  });

  it('runs one execution per investigation at a time, in arrival order', () => {
    expect(workflow.settings.concurrency).toEqual({
      key: 'investigation:{{ inputs.investigation_id | default: execution.id }}',
      strategy: 'queue',
      max: 1,
    });
  });

  it('takes the investigation and its subjects as inputs, and no concurrency key', () => {
    const [{ inputs }] = workflow.triggers;
    expect(Object.keys(inputs.properties)).toEqual(
      expect.arrayContaining(['investigation_id', 'subjects', 'context'])
    );
    expect(inputs.properties).not.toHaveProperty('concurrency_key');
    // Agent Builder titles the investigation from its first round; `title` is still accepted.
    expect(inputs.required).toEqual(['message']);
    expect(inputs.properties).toHaveProperty('title');
  });

  it('lets the agent record its findings: no output schema, no conversation of its own', () => {
    const investigate = requireStep('investigate') as WorkflowStep & Record<string, unknown>;
    expect(investigate).not.toHaveProperty('create-conversation');
    expect(investigate).not.toHaveProperty('public-conversation');
    expect(investigate.with).not.toHaveProperty('schema');
    expect(investigate.with).not.toHaveProperty('metadata');
    expect(NIGHTSHIFT_INVESTIGATION_WORKFLOW.yaml).not.toMatch(/ai\.attachment\./);
    expect(NIGHTSHIFT_INVESTIGATION_WORKFLOW.yaml).not.toContain('method: PATCH');
  });

  it('keeps delivery failures nonfatal and lets agent errors reach the workflow fallback', () => {
    for (const phase of ['started', 'completed']) {
      const notify = requireStep(`notify_${phase}`);
      expect(notify.type).toBe('nightshift.sendNotifications');
      expect(notify.with).toMatchObject({
        investigation_id: '{{ inputs.investigation_id | default: execution.id }}',
        phase,
      });
      expect(notify['on-failure']).toEqual({ continue: true });
    }
    expect(requireStep('investigate')['on-failure']).toBeUndefined();
    expect(requireStep('notify_completed').if).toBeUndefined();
    expect(requireStep('investigate').with?.conversation_id).toBe(
      '${{ steps.persist_investigation_started.output.conversation_id }}'
    );
  });

  it('handles terminal errors globally and after persistence retries, preserving the original error', () => {
    const definition = parse(NIGHTSHIFT_INVESTIGATION_WORKFLOW.yaml);
    const globalFailure = definition.settings['on-failure'];
    const persistenceFailure = requireStep('persist_investigation_started')['on-failure'] as {
      retry: { 'max-attempts': number };
      fallback: WorkflowStep[];
      continue?: boolean;
    };
    expect(globalFailure.continue).toBeUndefined();
    expect(persistenceFailure.continue).toBeUndefined();
    expect(persistenceFailure.retry['max-attempts']).toBe(3);
    for (const fallback of [globalFailure.fallback, persistenceFailure.fallback]) {
      expect(fallback).toHaveLength(1);
      expect(fallback[0]).toMatchObject({
        type: 'nightshift.handleInvestigationFailure',
        with: { investigation_id: '{{ inputs.investigation_id | default: execution.id }}' },
        'on-failure': { continue: true },
      });
      const engine = createWorkflowLiquidEngine({ outputDelimiterLeft: '${{' });
      expect(
        engine.parseAndRenderSync(fallback[0].with.reason, {
          error: { message: 'Failure detail '.repeat(2000) },
          steps: {
            persist_investigation_started: { error: { message: 'Failure detail '.repeat(2000) } },
          },
        })
      ).toHaveLength(10000);
      expect(engine.parseAndRenderSync(fallback[0].with.reason, {})).toBe('Investigation failed');
    }
  });

  // Nightshift tells an alert-recovery round from a user's message by how the message opens
  // (`isAlertRecoveryRound`), so nothing may come before the caller's message.
  it.each([
    ['an alert recovery', { source: 'alert', follow_up: 'alert_recovered' }],
    ['a user follow-up', { source: 'slack' }],
  ])("opens the agent's message with the caller's message on %s", (_case, context) => {
    const message = 'An alert in this investigation has recovered. Evidence follows.';
    const rendered = createWorkflowLiquidEngine().parseAndRenderSync(
      requireStep('investigate').with?.message ?? '',
      {
        inputs: { message, context },
      }
    );
    expect(rendered.startsWith(message)).toBe(true);
  });

  it('attributes agent calls to Nightshift under the shared investigation id', () => {
    expect(requireStep('investigate')).toMatchObject({
      'plugin-id': 'nightshift_investigation',
      'aggregate-by': 'nightshift',
      'product-solution': 'observability',
      'product-feature': 'nightshift',
    });
  });

  it('passes WorkflowSchema normalization', () => {
    const result = WorkflowSchema.safeParse(parse(NIGHTSHIFT_INVESTIGATION_WORKFLOW.yaml));
    expect(result.success ? null : result.error.issues).toBeNull();
  });

  it('accepts generic destinations and leaves connector-specific validation to runtime', () => {
    const validator = buildFieldsZodValidator(
      getInputsFromDefinition(parse(NIGHTSHIFT_INVESTIGATION_WORKFLOW.yaml))
    );
    const base = { message: 'Investigate', title: 'Test' };
    const destination = {
      type: 'slack',
      connector_id: 'slack',
      params: { channel: '#alerts', thread_ts: '1.2' },
    };
    expect(validator.safeParse({ ...base, notificationDestinations: [destination] }).success).toBe(
      true
    );
    expect(
      validator.safeParse({
        ...base,
        notificationDestinations: [
          { type: 'future-connector', connector_id: 'c', params: { recipient: 'user' } },
        ],
      }).success
    ).toBe(true);
    expect(
      validator.safeParse({ ...base, notificationDestinations: [{ ...destination, params: {} }] })
        .success
    ).toBe(true);
    expect(validator.safeParse(base).success).toBe(true);
  });

  it('enforces envelope bounds and rejects fields outside params', () => {
    const validator = buildFieldsZodValidator(
      getInputsFromDefinition(parse(NIGHTSHIFT_INVESTIGATION_WORKFLOW.yaml))
    );
    const base = { message: 'Investigate', title: 'Test' };
    const destination = { type: 'slack', connector_id: 'slack', params: { channel: '#alerts' } };
    const valid = (notificationDestinations: object[]) =>
      validator.safeParse({ ...base, notificationDestinations }).success;
    for (const [field, limit] of [
      ['type', 100],
      ['connector_id', 500],
    ] as const) {
      for (const value of [undefined, '', 'x'.repeat(limit + 1)])
        expect(valid([{ ...destination, [field]: value }])).toBe(false);
      expect(valid([{ ...destination, [field]: 'x'.repeat(limit) }])).toBe(true);
    }
    for (const field of ['automation_id', 'automation_name']) {
      expect(valid([{ ...destination, [field]: '' }])).toBe(true);
      expect(valid([{ ...destination, [field]: 'x'.repeat(500) }])).toBe(true);
      expect(valid([{ ...destination, [field]: 'x'.repeat(501) }])).toBe(false);
    }
    for (const params of [undefined, null, [], 'channel'])
      expect(valid([{ ...destination, params }])).toBe(false);
    for (const field of [
      'destination_index',
      'status',
      'attempt_id',
      'attempted_at',
      'message_ts',
      'error',
      'sent_at',
      'channel',
      'thread_ts',
    ])
      expect(valid([{ ...destination, [field]: 'sent' }])).toBe(false);
    expect(valid(Array(5).fill(destination))).toBe(true);
    expect(valid(Array(6).fill(destination))).toBe(false);
  });

  it('space-scopes the path of every kibana.request step', () => {
    const requestSteps = collectStepsByType(investigation.steps, 'kibana.request');
    const unscoped = requestSteps.filter(
      ({ with: params }) => !params?.path?.startsWith('/s/{{ workflow.spaceId }}/')
    );

    expect(requestSteps.length).toBeGreaterThan(0);
    expect(unscoped.map(({ name, with: params }) => `${name}: ${params?.path}`)).toEqual([]);
  });

  it('addresses the investigation by its id rather than the run', () => {
    const requestSteps = collectStepsByType(investigation.steps, 'kibana.request');

    for (const { with: params } of requestSteps) {
      expect(params?.path).toContain('{{ inputs.investigation_id | default: execution.id }}');
    }
    expect(requireStep('persist_investigation_started').with?.body).toEqual({
      execution_id: '{{ execution.id }}',
    });
  });

  it('continues the conversation _ensure resolves', () => {
    expect(requireStep('investigate').with).toMatchObject({
      conversation_id: '${{ steps.persist_investigation_started.output.conversation_id }}',
    });
    expect(NIGHTSHIFT_INVESTIGATION_WORKFLOW.yaml).not.toContain('inputs.conversation_id');
  });

  it('emits completion only on the success path and delegates failures to the hook', () => {
    expect(requireStep('emit_investigation_completed').with?.body).toEqual({ status: 'completed' });
    expect(requireStep('emit_investigation_completed').if).toBeUndefined();
    expect(requireStep('investigate')['on-failure']).toBeUndefined();
    expect(investigation.steps.some(({ type }) => type === 'workflow.fail')).toBe(false);
  });

  describe('online evals hand-off', () => {
    const classify = requireStep('classify_for_online_evals');
    const start = requireStep('start_online_evals') as WorkflowStep & {
      with: { 'workflow-id': string; 'run-as-mode': string; inputs: Record<string, string> };
    };

    it('starts scoring without waiting, as this run, only for a round worth scoring', () => {
      expect(start).toMatchObject({
        type: 'workflow.executeAsync',
        with: { 'workflow-id': NIGHTSHIFT_ONLINE_EVALS_WORKFLOW_ID, 'run-as-mode': 'inherit' },
      });
      const condition = (start.if ?? '').slice(3, -2);
      const engine = createWorkflowLiquidEngine();
      for (const [output, expected] of [
        [{ should_score: true }, true],
        [{ should_score: false }, false],
        [undefined, false],
      ] as const) {
        expect(
          engine.evalValueSync(condition, { steps: { classify_for_online_evals: { output } } })
        ).toBe(expected);
      }
    });

    it('never fails the investigation', () => {
      expect(classify['on-failure']).toEqual({ continue: true });
      expect(start['on-failure']).toEqual({ continue: true });
    });

    it('passes only inputs the scoring workflow declares, including every one it requires', () => {
      const [{ inputs: declared }] = parse(NIGHTSHIFT_ONLINE_EVALS_WORKFLOW.yaml)
        .triggers as Array<{
        inputs: { properties: Record<string, unknown>; required: string[] };
      }>;
      const passed = Object.keys(start.with.inputs);
      expect(passed.filter((name) => !(name in declared.properties))).toEqual([]);
      expect(declared.required.filter((name) => !passed.includes(name))).toEqual([]);
    });

    it.each([
      [
        'a first round',
        { alerts: [{ rule_type_id: 'apm.transaction_error_rate' }] },
        'apm.transaction_error_rate',
      ],
      [
        'a recovery round',
        { follow_up: 'alert_recovered', alert_rule_type: 'apm.transaction_error_rate' },
        'apm.transaction_error_rate',
      ],
      ['a run without an alert', { source: 'manual' }, undefined],
    ])('sends the alert rule type of %s', (_, context, expected) => {
      const expression = start.with.inputs.alert_rule_type.slice(3, -2);
      expect(createWorkflowLiquidEngine().evalValueSync(expression, { inputs: { context } })).toBe(
        expected
      );
    });

    it('sends the run start as a date the score step can read, to the millisecond', () => {
      const startedAt = new Date('2026-11-02T15:04:05.123Z');
      const rendered = createWorkflowLiquidEngine().parseAndRenderSync(
        start.with.inputs.investigation_started_at,
        { execution: { startedAt } }
      );
      expect(Date.parse(rendered)).toBe(startedAt.getTime());
      expect(classify.with?.investigation_started_at).toBe(
        start.with.inputs.investigation_started_at
      );
    });
  });

  describe('alert outcome tracking', () => {
    const track = () =>
      requireStep('track_alert_outcome') as WorkflowStep & { with: Record<string, string> };

    it('runs last and never fails the investigation', () => {
      expect(track().type).toBe('nightshift.alertOutcomes.track');
      expect(track()['on-failure']).toEqual({ continue: true });
    });

    it.each([
      ['a first round', {}, undefined],
      ['a thread follow-up', { is_follow_up: true }, true],
    ])('passes whether %s is a follow-up', (_, context, expected) => {
      const expression = track().with.is_follow_up.slice(3, -2);
      expect(createWorkflowLiquidEngine().evalValueSync(expression, { inputs: { context } })).toBe(
        expected
      );
    });

    it('sends the run start the same way as online evals', () => {
      expect(track().with.investigation_started_at).toBe(
        requireStep('classify_for_online_evals').with?.investigation_started_at
      );
    });
  });

  it('knows nothing about Slack', () => {
    expect(NIGHTSHIFT_INVESTIGATION_WORKFLOW.yaml).not.toMatch(/slack/i);
  });
});

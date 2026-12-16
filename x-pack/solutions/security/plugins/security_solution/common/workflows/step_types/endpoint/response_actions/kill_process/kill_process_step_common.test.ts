/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { StepCategory } from '@kbn/workflows';
import { waitTimeoutErrorMessage } from '../schemas';
import {
  KillProcessStepId,
  killProcessInputSchema,
  killProcessOutputSchema,
  killProcessStepCommonDefinition,
} from './kill_process_step_common';

describe('kill_process_step_common', () => {
  it('defines the tech preview Security kill process step', () => {
    expect(KillProcessStepId).toBe('security.killProcess');
    expect(killProcessStepCommonDefinition).toMatchObject({
      id: KillProcessStepId,
      category: StepCategory.KibanaSecurity,
      stability: 'tech_preview',
      label: 'Kill process (Elastic Defend)',
    });
    expect(killProcessStepCommonDefinition.inputSchema).toBe(killProcessInputSchema);
    expect(killProcessStepCommonDefinition.outputSchema).toBe(killProcessOutputSchema);
    expect(killProcessStepCommonDefinition.description).toBe(
      'Kill a process on Elastic Defend hosts and wait for each host to confirm.'
    );
    expect(killProcessStepCommonDefinition.description.length).toBeLessThanOrEqual(100);
    expect(Object.keys(killProcessInputSchema.shape)).toEqual([
      'endpoint_ids',
      'agent_type',
      'comment',
      'alert_ids',
      'case_ids',
      'wait_timeout',
      'pid',
      'entity_id',
      'kill_descendants',
    ]);
  });

  it('describes process targets and descendants within 120 characters', () => {
    const {
      pid,
      entity_id: entityId,
      kill_descendants: descendants,
    } = killProcessInputSchema.shape;
    for (const field of [pid, entityId, descendants]) {
      expect(field.description).toEqual(expect.any(String));
      expect(field.description?.length).toBeLessThanOrEqual(120);
    }
    for (const field of [pid, entityId]) {
      expect(field.description).toContain('exactly one of pid or entity_id');
    }
  });

  it.each([{}, { pid: 12, entity_id: 'abc' }])('rejects invalid target count %j', (target) => {
    expect(
      killProcessInputSchema.safeParse({ endpoint_ids: ['a'], ...target }).error?.issues
    ).toContainEqual(
      expect.objectContaining({ path: ['pid'], message: 'Set exactly one of pid or entity_id.' })
    );
  });

  it.each([
    { endpoint_ids: ['a', 'b'], pid: 12 },
    { endpoint_ids: ['a', 'b'], pid: '12' },
    // Duplicates are not collapsed: the rule counts the ids as written.
    { endpoint_ids: ['a', 'a'], pid: 12 },
  ])('rejects a pid with several endpoint_ids %j', (input) => {
    expect(killProcessInputSchema.safeParse(input).error?.issues).toEqual([
      expect.objectContaining({
        path: ['pid'],
        message:
          'pid identifies a process on one host only. With several endpoint_ids, use entity_id.',
      }),
    ]);
  });

  it('accepts an entity_id with several endpoint_ids', () => {
    const input = { endpoint_ids: ['a', 'b'], entity_id: 'abc' };
    expect(killProcessInputSchema.parse(input)).toEqual(input);
  });

  it.each([{ pid: 12 }, { pid: '1234' }, { entity_id: 'abc', kill_descendants: true }])(
    'accepts a process target %j',
    (target) => {
      const input = { endpoint_ids: ['a'], ...target };
      expect(killProcessInputSchema.parse(input)).toEqual(input);
    }
  );

  it.each([{ pid: '12a' }, { pid: 1.5 }, { entity_id: ' ' }])(
    'rejects invalid target %j',
    (target) => {
      expect(killProcessInputSchema.safeParse({ endpoint_ids: ['a'], ...target }).success).toBe(
        false
      );
    }
  );

  it('uses the confirm wait timeout cap', () => {
    const input = { endpoint_ids: ['a'], pid: 12 };
    expect(killProcessInputSchema.safeParse({ ...input, wait_timeout: '1h' }).success).toBe(true);
    expect(
      killProcessInputSchema.safeParse({ ...input, wait_timeout: '2h' }).error?.issues
    ).toContainEqual(
      expect.objectContaining({ path: ['wait_timeout'], message: waitTimeoutErrorMessage(3600000) })
    );
  });

  it('preserves reported process fields and accepts hosts without them', () => {
    const output = {
      status: 'success',
      action_ids: ['action-1'],
      started_at: '2026-12-14T10:00:00.000Z',
      dropped_endpoint_ids: [],
      results: [
        {
          endpoint_id: 'a',
          agent_type: 'endpoint',
          status: 'success',
          pid: 42,
          entity_id: 'e-42',
          command: '/bin/x',
        },
        { endpoint_id: 'b', agent_type: 'endpoint', status: 'success' },
      ],
    };
    expect(killProcessOutputSchema.parse(output)).toEqual(output);
  });

  it('documents targeting, outcomes, permissions and dispatch risks without braces', () => {
    const { details } = killProcessStepCommonDefinition.documentation ?? {};
    for (const text of [
      'endpoint_ids',
      'wait_timeout',
      'default 15m, max 1h',
      'Set exactly one of pid or entity_id',
      'use entity_id',
      'also kills child processes',
      'Elastic Defend 9.6 or later on every host',
      'UNSUPPORTED_AGENT_CAPABILITY',
      'no action is created',
      'After the request is accepted, the step never fails',
      'success/partial/failed/timed_out',
      'error_code',
      "isn't idempotent",
      'every run creates a new action',
      'on-failure.retry',
      'step-level timeout',
      'settings.concurrency',
      'Security (Read), Process Operations (All) and Response Actions History (Read)',
      'Enterprise',
      'before dispatch',
      'MISSING_PRIVILEGE',
      'waitForApproval',
      'approver',
      'unless the workflow runs as a service account',
      'pid, entity_id and command',
      'missing when the final status read fails',
      'AGENTS_NOT_IN_SPACE',
      'dropped_endpoint_ids',
      'DISPATCH_UNCONFIRMED',
      'ACTION_NOT_VISIBLE',
      'STATUS_UNREADABLE_FORBIDDEN',
      'access is lost after',
      'the process may already be killed',
    ]) {
      expect(details).toContain(text);
    }
    expect(details).not.toMatch(/[{}]/);
  });

  it('provides exactly one kill step inside the approved branch', () => {
    const { examples } = killProcessStepCommonDefinition.documentation ?? {};
    expect(examples).toHaveLength(1);
    const example = examples?.[0] ?? '';
    const yaml = /```yaml\n([\s\S]*?)```/.exec(example)?.[1] ?? '';
    const steps = parse(yaml) as Array<{ type: string }>;
    expect(steps.map(({ type }) => type)).toEqual(['waitForApproval', 'if']);
    expect(steps[0]).toMatchObject({
      with: { message: expect.stringContaining('process.entity_id') },
    });
    expect(steps[0]).toMatchObject({ with: { message: expect.stringContaining('host.name') } });
    expect(steps[1]).toMatchObject({
      condition: '${{ steps.approve.output.response.approved == true }}',
      steps: [
        {
          type: 'security.killProcess',
          with: {
            endpoint_ids: ['{{ event.alerts[0].agent.id }}'],
            entity_id: '{{ event.alerts[0].process.entity_id }}',
            alert_ids: ['{{ event.alerts[0]._id }}'],
            comment: expect.any(String),
            wait_timeout: '15m',
          },
        },
      ],
    });
    expect(steps[1]).not.toHaveProperty('else');
    expect(yaml.match(/type: security\.killProcess/g)).toHaveLength(1);
    expect(example).toContain(
      '# Do not retry this step: each run creates a new kill-process action.'
    );
  });
});

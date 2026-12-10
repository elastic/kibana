/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { StepCategory } from '@kbn/workflows';
import { responseActionStepOutputSchema, waitTimeoutErrorMessage } from '../schemas';
import {
  IsolateHostStepId,
  isolateHostInputSchema,
  isolateHostOutputSchema,
  isolateHostStepCommonDefinition,
} from './isolate_host_step_common';

describe('isolate_host_step_common', () => {
  describe('isolateHostStepCommonDefinition', () => {
    it('should define the tech preview Security isolate host step', () => {
      expect(IsolateHostStepId).toBe('security.isolateHost');
      expect(isolateHostStepCommonDefinition).toMatchObject({
        id: IsolateHostStepId,
        category: StepCategory.KibanaSecurity,
        stability: 'tech_preview',
        label: 'Isolate host (Elastic Defend)',
        description:
          'Isolate Elastic Defend hosts from the network and wait for each host to confirm.',
      });
      expect(isolateHostStepCommonDefinition.description.length).toBeLessThanOrEqual(100);
      expect(isolateHostStepCommonDefinition.inputSchema).toBe(isolateHostInputSchema);
      expect(isolateHostStepCommonDefinition.outputSchema).toBe(responseActionStepOutputSchema);
      expect(isolateHostOutputSchema).toBe(responseActionStepOutputSchema);
    });

    it('should document the outcome, re-dispatch risks and required permissions', () => {
      const { details } = isolateHostStepCommonDefinition.documentation ?? {};
      expect(details).toContain('endpoint_ids');
      expect(details).toContain('wait_timeout');
      expect(details).toContain('default 15m, max 1h');
      expect(details).toContain('Isolation keeps running on the host after the step returns');
      expect(details).toContain('After the request is accepted, the step never fails');
      expect(details).toContain('success');
      expect(details).toContain('partial');
      expect(details).toContain('failed');
      expect(details).toContain('timed_out');
      expect(details).toContain('error_code');
      expect(details).toContain("isn't idempotent");
      expect(details).toContain('every run creates a new action');
      expect(details).toContain('timeout');
      expect(details).toContain('on-failure.retry');
      expect(details).toContain("don't use either on this step");
      expect(details).toContain('settings.concurrency');
      expect(details).toContain('Security (Read)');
      expect(details).toContain('Host Isolation (All)');
      expect(details).toContain('Response Actions History (Read)');
      expect(details).toContain('Platinum or higher');
      expect(details).toContain('waitForApproval');
      expect(details).toContain('approver');
      expect(details).toContain('STATUS_UNREADABLE_FORBIDDEN');
      expect(details).toContain('creates no action');
      expect(details).toContain(
        'Security (Read) and Host Isolation (All). The response actions API checks both when the request is sent'
      );
      expect(details).not.toMatch(/Host Isolation \(All\) and Response Actions History/);
      expect(details).toContain('host may be isolated');
      expect(details).toContain('unless the workflow runs as a service account');
      expect(details).not.toMatch(/[{}]/);
    });

    it('should provide one approval and isolate YAML example warning against retries', () => {
      const { examples } = isolateHostStepCommonDefinition.documentation ?? {};
      expect(examples).toHaveLength(1);
      expect(examples?.[0]).toContain('```yaml');
      expect(examples?.[0]).toContain('type: waitForApproval');
      expect(examples?.[0]).toContain('type: security.isolateHost');
      expect(examples?.[0]).toContain(
        'condition: "${{ steps.approve.output.response.approved == true }}"'
      );
      expect(examples?.[0]).toContain('Do not retry this step');
      expect(examples?.[0]).toContain('endpoint_ids: ["{{ event.alerts[0].agent.id }}"]');
      expect(examples?.[0]).toContain('wait_timeout: 15m');
    });

    it('should only isolate inside the approved branch of the example', () => {
      const example = isolateHostStepCommonDefinition.documentation?.examples?.[0] ?? '';
      const yaml = /```yaml\n([\s\S]*?)```/.exec(example)?.[1];
      expect(yaml).toBeDefined();
      const steps = parse(yaml ?? '') as Array<{
        type: string;
        condition?: string;
        steps?: unknown[];
      }>;

      expect(steps.map(({ type }) => type)).toEqual(['waitForApproval', 'if']);
      expect(steps[1]).toMatchObject({
        condition: '${{ steps.approve.output.response.approved == true }}',
        steps: [{ name: 'isolate', type: 'security.isolateHost' }],
      });
      // A decline must never isolate: no `else` branch, and the only isolate step is the approved one.
      expect(steps[1]).not.toHaveProperty('else');
      expect(yaml?.match(/type: security\.isolateHost/g)).toHaveLength(1);
    });
  });

  describe('isolateHostInputSchema', () => {
    it('should accept the shared confirm inputs without introducing a timeout field', () => {
      const input = {
        endpoint_ids: ['a'],
        agent_type: 'endpoint',
        comment: 'Isolated by workflow',
        alert_ids: ['alert-1'],
        case_ids: ['case-1'],
        wait_timeout: '1h',
      };
      expect(isolateHostInputSchema.parse(input)).toEqual(input);
      expect(isolateHostInputSchema.shape).not.toHaveProperty('timeout');
    });

    it('should enforce the shared confirm wait timeout cap with its error message', () => {
      const result = isolateHostInputSchema.safeParse({ endpoint_ids: ['a'], wait_timeout: '2h' });
      expect(result.success).toBe(false);
      expect(result.error?.issues).toEqual([
        expect.objectContaining({
          path: ['wait_timeout'],
          message: waitTimeoutErrorMessage(3600000),
        }),
      ]);
    });
  });
});

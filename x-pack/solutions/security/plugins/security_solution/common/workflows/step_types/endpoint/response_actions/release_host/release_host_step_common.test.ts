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
  ReleaseHostStepId,
  releaseHostInputSchema,
  releaseHostOutputSchema,
  releaseHostStepCommonDefinition,
} from './release_host_step_common';

describe('release_host_step_common', () => {
  describe('releaseHostStepCommonDefinition', () => {
    it('should define the tech preview Security release host step', () => {
      expect(ReleaseHostStepId).toBe('security.releaseHost');
      expect(releaseHostStepCommonDefinition).toMatchObject({
        id: ReleaseHostStepId,
        category: StepCategory.KibanaSecurity,
        stability: 'tech_preview',
        label: 'Release host (Elastic Defend)',
        description:
          'Release isolated Elastic Defend hosts back to the network and wait for each host to confirm.',
      });
      expect(releaseHostStepCommonDefinition.description.length).toBeLessThanOrEqual(100);
      expect(releaseHostStepCommonDefinition.inputSchema).toBe(releaseHostInputSchema);
      expect(releaseHostStepCommonDefinition.outputSchema).toBe(responseActionStepOutputSchema);
      expect(releaseHostOutputSchema).toBe(responseActionStepOutputSchema);
    });

    it('should document the outcome, re-dispatch risks and required permissions', () => {
      const { details } = releaseHostStepCommonDefinition.documentation ?? {};
      expect(details).toContain('endpoint_ids');
      expect(details).toContain('wait_timeout');
      expect(details).toContain('default 15m, max 1h');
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
      expect(details).toContain('adds no license check of its own');
      expect(details).toContain('Workflows requires Enterprise');
      expect(details).not.toContain('any license');
      expect(details).toContain('release is still sent');
      expect(details).toContain('MISSING_PRIVILEGE');
      expect(details).toContain('AGENTS_NOT_IN_SPACE');
      expect(details).toContain('dropped_endpoint_ids');
      expect(details).toContain('DISPATCH_UNCONFIRMED');
      expect(details).toContain('ACTION_NOT_VISIBLE');
      expect(details).toContain('host may be released');
      expect(details).toContain('unless the workflow runs as a service account');
      expect(details).not.toMatch(/[{}]/);
    });

    it('should provide one approval and release YAML example warning against retries', () => {
      const { examples } = releaseHostStepCommonDefinition.documentation ?? {};
      expect(examples).toHaveLength(1);
      expect(examples?.[0]).toContain('```yaml');
      expect(examples?.[0]).toContain('type: waitForApproval');
      expect(examples?.[0]).toContain('type: security.releaseHost');
      expect(examples?.[0]).toContain(
        'condition: "${{ steps.approve.output.response.approved == true }}"'
      );
      expect(examples?.[0]).toContain(
        '# Do not retry this step: each run creates a new release action.'
      );
      expect(examples?.[0]).toContain('endpoint_ids: ["{{ event.alerts[0].agent.id }}"]');
      expect(examples?.[0]).toContain('wait_timeout: 15m');
    });

    it('should only release inside the approved branch of the example', () => {
      const example = releaseHostStepCommonDefinition.documentation?.examples?.[0] ?? '';
      const yaml = /```yaml\n([\s\S]*?)```/.exec(example)?.[1];
      expect(yaml).toBeDefined();
      const steps = parse(yaml ?? '') as Array<{
        type: string;
        condition?: string;
        steps?: Array<{ name: string; type: string }>;
      }>;

      expect(steps.map(({ type }) => type)).toEqual(['waitForApproval', 'if']);
      expect(steps[1]).toMatchObject({
        condition: '${{ steps.approve.output.response.approved == true }}',
        steps: [{ name: 'release', type: 'security.releaseHost' }],
      });
      // A decline must never release: no `else` branch, and the only release step is the approved one.
      expect(steps[1]).not.toHaveProperty('else');
      expect(yaml?.match(/type: security\.releaseHost/g)).toHaveLength(1);
    });
  });

  describe('releaseHostInputSchema', () => {
    it('should accept the shared confirm inputs without introducing a timeout field', () => {
      const input = {
        endpoint_ids: ['a'],
        agent_type: 'endpoint',
        comment: 'Released by workflow',
        alert_ids: ['alert-1'],
        case_ids: ['case-1'],
        wait_timeout: '1h',
      };
      expect(releaseHostInputSchema.parse(input)).toEqual(input);
      expect(Object.keys(releaseHostInputSchema.shape)).toEqual([
        'endpoint_ids',
        'agent_type',
        'comment',
        'alert_ids',
        'case_ids',
        'wait_timeout',
      ]);
    });

    it('should enforce the shared confirm wait timeout cap with its error message', () => {
      const result = releaseHostInputSchema.safeParse({ endpoint_ids: ['a'], wait_timeout: '2h' });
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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { SIGNIFICANT_EVENTS_DETECTIONS_LEARNING_WORKFLOW } from './detections_learning';

interface WorkflowStep {
  name: string;
  type?: string;
  condition?: string;
  'agent-id'?: string;
  'reasoning-level'?: string;
  'plugin-id'?: string;
  'create-conversation'?: boolean;
  steps?: WorkflowStep[];
  with?: Record<string, unknown>;
}

interface WorkflowYaml {
  enabled: boolean;
  settings: { run_as: string };
  triggers: Array<{ type: string }>;
  steps: WorkflowStep[];
}

const SERVICE_ACCOUNT_ID = 'kibana/nightshift_detection';

const findStep = (steps: WorkflowStep[], name: string): WorkflowStep | undefined => {
  for (const step of steps) {
    if (step.name === name) {
      return step;
    }
    const nested = step.steps ? findStep(step.steps, name) : undefined;
    if (nested) {
      return nested;
    }
  }
  return undefined;
};

const requireStep = (steps: WorkflowStep[], name: string): WorkflowStep => {
  const step = findStep(steps, name);
  if (!step) {
    throw new Error(`Missing step ${name}`);
  }
  return step;
};

describe('detections learning workflow', () => {
  const workflow = parse(
    SIGNIFICANT_EVENTS_DETECTIONS_LEARNING_WORKFLOW.yamlTemplate({
      serviceAccountId: SERVICE_ACCOUNT_ID,
    })
  ) as WorkflowYaml;

  it('learns from a completed investigation round only when the flag is on and a source is enabled', () => {
    expect(SIGNIFICANT_EVENTS_DETECTIONS_LEARNING_WORKFLOW.id).toBe(
      'system-significant-events-detections-learning'
    );
    expect(SIGNIFICANT_EVENTS_DETECTIONS_LEARNING_WORKFLOW.pluginId).toBe('nightshiftDetection');
    expect(SIGNIFICANT_EVENTS_DETECTIONS_LEARNING_WORKFLOW.management).toEqual({
      lifecycle: 'dynamic',
      versionStrategy: 'auto',
      enablement: 'restorable',
    });
    expect(workflow.triggers).toEqual([{ type: 'nightshift-investigations.roundCompleted' }]);
    expect(workflow.settings.run_as).toBe(SERVICE_ACCOUNT_ID);
    expect(workflow.enabled).toBe(false);

    const refuse = requireStep(workflow.steps, 'refuse_direct_runs');
    expect(refuse.condition).toBe(
      'not execution.triggeredBy : "nightshift-investigations.roundCompleted"'
    );
    expect(refuse.steps?.[0].type).toBe('workflow.fail');

    const gate = requireStep(workflow.steps, 'when_enabled');
    expect(gate.condition).toBe(
      '${{ steps.check_enabled.output.enabled == true and steps.check_enabled.output.has_enabled_source == true }}'
    );

    const transcript = requireStep(workflow.steps, 'load_transcript');
    expect(transcript.with).toEqual({
      investigation_id: '{{ event.investigation_id }}',
      round_id: '{{ event.round_id }}',
    });

    const learn = requireStep(workflow.steps, 'learn');
    expect(learn.type).toBe('ai.agent');
    expect(learn['agent-id']).toBe('significant-events.detections-learning');
    expect(learn['reasoning-level']).toBe('high');
    expect(learn['plugin-id']).toBe('nightshift_detections_learning');
    expect(learn['create-conversation']).toBe(true);
    expect(learn.with).not.toHaveProperty('conversation_id');
  });
});

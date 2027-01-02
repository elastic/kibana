/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { DYNATRACE_ALERT_TRANSLATION_WORKFLOW } from '.';
import DYNATRACE_ALERT_TRANSLATION_YAML from './dynatrace_alert_translation.yaml';
import { ALL_CONNECTOR_IDS } from '../../../common/constants';
import { createWorkflowLiquidEngine } from '../../../common/utils';

describe('Dynatrace alert translation managed workflow', () => {
  const workflow = parse(DYNATRACE_ALERT_TRANSLATION_YAML);
  const { with: createAlertInput } = workflow.steps[0];
  const render = (template: string, body: Record<string, unknown>): string =>
    createWorkflowLiquidEngine().parseAndRenderSync(template, { event: { body } });

  it('is not billable', () => {
    expect(DYNATRACE_ALERT_TRANSLATION_WORKFLOW.billable).toBe(false);
  });

  it('subscribes to every Dynatrace connector instance', () => {
    expect(workflow).toEqual(
      expect.objectContaining({
        triggers: [
          {
            type: 'dynatrace.alert',
            'connector-id': ALL_CONNECTOR_IDS,
          },
        ],
      })
    );
  });

  it('runs the notifications of one problem one at a time', () => {
    expect(workflow.settings.concurrency).toEqual({
      key: `${DYNATRACE_ALERT_TRANSLATION_WORKFLOW.id}:{{ event.body.PID }}`,
      strategy: 'queue',
      max: 1,
    });
  });

  it('maps Dynatrace problem notifications into alert events and continues on invalid payloads', () => {
    expect(workflow).toEqual(
      expect.objectContaining({
        steps: [
          expect.objectContaining({
            name: 'create_dynatrace_alert',
            type: 'alerting.create_alert',
            with: expect.objectContaining({
              source: 'dynatrace',
              fingerprint: '{{ event.body.PID }}',
              alert_status:
                '{% if event.body.State == "RESOLVED" %}inactive{% else %}active{% endif %}',
              data: expect.objectContaining({
                rule_name: '{{ event.body.ProblemTitle }}',
                problem_id: '{{ event.body.PID }}',
                display_id: '{{ event.body.ProblemID }}',
                source_alert_url: '{{ event.body.ProblemURL }}',
                priority: '{{ event.body.ProblemSeverity }}',
                impacted_entities: '${{ event.body.ImpactedEntities }}',
              }),
            }),
            'on-failure': { continue: true },
          }),
        ],
      })
    );
  });

  it('uses the problem PID as the alert fingerprint', () => {
    expect(
      render(createAlertInput.fingerprint, { PID: '-5125468176648254814_1684144800000V2' })
    ).toBe('-5125468176648254814_1684144800000V2');
  });

  it.each([
    ['a plain string', 'INFRASTRUCTURE', 'INFRASTRUCTURE'],
    ['a single level list', ['Environment'], 'Environment'],
    ['a multi level list', ['Infrastructure', 'Services'], 'Infrastructure, Services'],
    ['a missing value', undefined, ''],
  ])('renders the impact from %s', (_description, impact, expected) => {
    expect(render(createAlertInput.data.impact, { ProblemImpact: impact })).toBe(expected);
  });

  it('maps the RESOLVED state to inactive', () => {
    expect(render(createAlertInput.alert_status, { State: 'RESOLVED' })).toBe('inactive');
  });

  it.each(['OPEN', 'MERGED'])('maps the %p state to active', (state) => {
    expect(render(createAlertInput.alert_status, { State: state })).toBe('active');
  });
});

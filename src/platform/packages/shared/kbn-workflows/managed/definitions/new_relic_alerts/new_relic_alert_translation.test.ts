/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { NEW_RELIC_ALERT_TRANSLATION_WORKFLOW } from '.';
import NEW_RELIC_ALERT_TRANSLATION_YAML from './new_relic_alert_translation.yaml';
import { ALL_CONNECTOR_IDS } from '../../../common/constants';
import { createWorkflowLiquidEngine } from '../../../common/utils';

describe('New Relic alert translation managed workflow', () => {
  const workflow = parse(NEW_RELIC_ALERT_TRANSLATION_YAML);
  const alertStatusTemplate = workflow.steps[0].with.alert_status;
  const renderAlertStatus = (state: string): string =>
    createWorkflowLiquidEngine().parseAndRenderSync(alertStatusTemplate, {
      event: { body: { state } },
    });

  it('is not billable', () => {
    expect(NEW_RELIC_ALERT_TRANSLATION_WORKFLOW.billable).toBe(false);
  });

  it('subscribes to every New Relic connector instance', () => {
    expect(workflow).toEqual(
      expect.objectContaining({
        triggers: [
          {
            type: 'new_relic.alert',
            'connector-id': ALL_CONNECTOR_IDS,
          },
        ],
      })
    );
  });

  it('runs the notifications of one issue one at a time', () => {
    expect(workflow.settings.concurrency).toEqual({
      key: `${NEW_RELIC_ALERT_TRANSLATION_WORKFLOW.id}:{{ event.body.id }}`,
      strategy: 'queue',
      max: 1,
    });
  });

  it('maps New Relic issue events into alert events and continues on invalid payloads', () => {
    expect(workflow).toEqual(
      expect.objectContaining({
        steps: [
          expect.objectContaining({
            name: 'create_new_relic_alert',
            type: 'alerting.create_alert',
            with: expect.objectContaining({
              source: 'new_relic',
              fingerprint: '{{ event.body.id }}',
              alert_status:
                '{% if event.body.state == "CLOSED" %}inactive{% else %}active{% endif %}',
              data: expect.objectContaining({
                rule_name: '{{ event.body.title }}',
                source_alert_url: '{{ event.body.issueUrl }}',
                issue_id: '{{ event.body.id }}',
                state: '{{ event.body.state }}',
                priority: '{{ event.body.priority }}',
                trigger: '{{ event.body.trigger }}',
              }),
            }),
            'on-failure': { continue: true },
          }),
        ],
      })
    );
  });

  it('keeps the list fields as lists', () => {
    expect(workflow.steps[0].with.data).toEqual(
      expect.objectContaining({
        impacted_entities: '${{ event.body.impactedEntities }}',
        sources: '${{ event.body.sources }}',
        alert_policy_names: '${{ event.body.alertPolicyNames }}',
        alert_condition_names: '${{ event.body.alertConditionNames }}',
      })
    );
  });

  describe('timestamp', () => {
    const timestampTemplate = workflow.steps[0].with.timestamp;
    const renderTimestamp = (body: Record<string, unknown>): string =>
      createWorkflowLiquidEngine().parseAndRenderSync(timestampTemplate, { event: { body } });

    it.each([
      [1713769708699, '2024-04-22T07:08:28.699Z'],
      [1686059107000, '2023-06-06T13:45:07.000Z'],
      [1686059107001, '2023-06-06T13:45:07.001Z'],
      [1686059107999, '2023-06-06T13:45:07.999Z'],
    ])('renders the epoch millisecond updatedAt %d as %s', (updatedAt, expected) => {
      expect(renderTimestamp({ updatedAt })).toBe(expected);
    });

    it('falls back to the current time when updatedAt is missing', () => {
      const before = Date.now();
      const rendered = renderTimestamp({});
      expect(rendered).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(Date.parse(rendered)).toBeGreaterThanOrEqual(before - 1000);
      expect(Date.parse(rendered)).toBeLessThanOrEqual(Date.now() + 1000);
    });
  });

  it('maps the CLOSED state to inactive', () => {
    expect(renderAlertStatus('CLOSED')).toBe('inactive');
  });

  it.each(['CREATED', 'ACTIVATED'])('maps the %s state to active', (state) => {
    expect(renderAlertStatus(state)).toBe('active');
  });
});

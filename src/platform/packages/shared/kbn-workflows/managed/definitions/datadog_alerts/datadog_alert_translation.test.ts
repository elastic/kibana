/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { DATADOG_ALERT_TRANSLATION_WORKFLOW } from '.';
import DATADOG_ALERT_TRANSLATION_YAML from './datadog_alert_translation.yaml';
import { ALL_CONNECTOR_IDS } from '../../../common/constants';
import { createWorkflowLiquidEngine } from '../../../common/utils';

describe('Datadog alert translation managed workflow', () => {
  const workflow = parse(DATADOG_ALERT_TRANSLATION_YAML);
  const alertStatusTemplate = workflow.steps[1].with.alert_status;
  const renderAlertStatus = (alertTransition: string): string =>
    createWorkflowLiquidEngine().parseAndRenderSync(alertStatusTemplate, {
      event: { body: { alert_transition: alertTransition } },
    });
  const routingTagsExpression: string = workflow.steps[1].with.routing.tags;
  const resolveRoutingTags = (steps: Record<string, unknown>): unknown =>
    createWorkflowLiquidEngine().evalValueSync(
      routingTagsExpression
        .replace(/^\$\{\{/, '')
        .replace(/\}\}$/, '')
        .trim(),
      { steps }
    );

  it('is not billable', () => {
    expect(DATADOG_ALERT_TRANSLATION_WORKFLOW.billable).toBe(false);
  });

  it('subscribes to every Datadog connector instance', () => {
    expect(workflow).toEqual(
      expect.objectContaining({
        triggers: [
          {
            type: 'datadog.alert',
            'connector-id': ALL_CONNECTOR_IDS,
          },
        ],
      })
    );
  });

  it('looks up the external source by connector id before mapping, and continues on failure', () => {
    expect(workflow.steps[0]).toEqual({
      name: 'find_external_source',
      type: 'kibana.request',
      with: {
        method: 'GET',
        path: '/s/{{ workflow.spaceId }}/internal/alerting/v2/external_sources',
        headers: { 'x-elastic-internal-origin': 'kibana' },
        query: {
          connector_id: '{{ event.connectorId }}',
          per_page: 1,
        },
      },
      'on-failure': { continue: true },
    });
  });

  it('maps Datadog lifecycle events into alert events and continues on invalid payloads', () => {
    expect(workflow).toEqual(
      expect.objectContaining({
        steps: [
          expect.objectContaining({ name: 'find_external_source' }),
          expect.objectContaining({
            name: 'create_datadog_alert',
            type: 'alerting.create_alert',
            with: expect.objectContaining({
              source: 'datadog',
              fingerprint: '{{ event.body.monitor_id }}:{{ event.body.scopes }}',
              alert_status:
                '{% assign transition_prefix = event.body.alert_transition | slice: 0, 9 %}{% if transition_prefix == "Recovered" %}inactive{% else %}active{% endif %}',
              routing: {
                tags: '${{ steps.find_external_source.output.items[0].metadata.routing_tags }}',
              },
              data: expect.objectContaining({
                rule_name: '{{ event.body.title }}',
                monitor_id: '{{ event.body.monitor_id }}',
                source_alert_url: '{{ event.body.url }}',
                message: '{{ event.body.message }}',
                priority: '{{ event.body.severity }}',
              }),
            }),
            'on-failure': { continue: true },
          }),
        ],
      })
    );
  });

  it('resolves routing tags from the external source found for the connector', () => {
    expect(
      resolveRoutingTags({
        find_external_source: {
          output: { items: [{ metadata: { name: 'Prod', routing_tags: ['sre', 'payments'] } }] },
        },
      })
    ).toEqual(['sre', 'payments']);
  });

  it.each([
    [
      'the external source has no routing tags',
      { output: { items: [{ metadata: { name: 'Prod' } }] } },
    ],
    ['no external source matches the connector', { output: { items: [], total: 0 } }],
    ['the lookup response body is empty', { output: {} }],
    ['the lookup response has no body', { output: undefined }],
    ['the lookup step failed', { error: { message: 'Not Found' } }],
  ])('resolves routing tags to undefined when %s', (_label, findExternalSource) => {
    expect(resolveRoutingTags({ find_external_source: findExternalSource })).toBeUndefined();
  });

  it('resolves routing tags to undefined when the lookup step did not run', () => {
    expect(resolveRoutingTags({})).toBeUndefined();
  });

  it.each(['Recovered', 'Recovered from Warn', 'Recovered from No Data'])(
    'maps the %s transition to inactive',
    (alertTransition) => {
      expect(renderAlertStatus(alertTransition)).toBe('inactive');
    }
  );

  it('maps other transitions to active', () => {
    expect(renderAlertStatus('Triggered')).toBe('active');
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { GRAFANA_ALERT_TRANSLATION_WORKFLOW } from '.';
import GRAFANA_ALERT_TRANSLATION_YAML from './grafana_alert_translation.yaml';
import { ALL_CONNECTOR_IDS } from '../../../common/constants';
import { createWorkflowLiquidEngine } from '../../../common/utils';

describe('Grafana alert translation managed workflow', () => {
  const workflow = parse(GRAFANA_ALERT_TRANSLATION_YAML);
  const [foreachStep] = workflow.steps;
  const [createAlertStep] = foreachStep.steps;
  const renderAlertStatus = (status: unknown): string =>
    createWorkflowLiquidEngine().parseAndRenderSync(createAlertStep.with.alert_status, {
      foreach: { item: { status } },
    });

  const renderTimestamp = (item: Record<string, unknown>): string =>
    createWorkflowLiquidEngine().parseAndRenderSync(createAlertStep.with.timestamp, {
      foreach: { item },
    });

  it('is not billable', () => {
    expect(GRAFANA_ALERT_TRANSLATION_WORKFLOW.billable).toBe(false);
  });

  it('subscribes to every Grafana connector instance', () => {
    expect(workflow).toEqual(
      expect.objectContaining({
        triggers: [
          {
            type: 'grafana.alert',
            'connector-id': ALL_CONNECTOR_IDS,
          },
        ],
      })
    );
  });

  it('iterates over every alert in the notification', () => {
    expect(foreachStep).toEqual(
      expect.objectContaining({
        name: 'for_each_grafana_alert',
        type: 'foreach',
        foreach: '{{ event.body.alerts }}',
      })
    );
    expect(foreachStep.steps).toHaveLength(1);
  });

  it('maps each Grafana alert into an alert event and continues on invalid alerts', () => {
    expect(createAlertStep).toEqual(
      expect.objectContaining({
        name: 'create_grafana_alert',
        type: 'alerting.create_alert',
        with: expect.objectContaining({
          source: 'grafana',
          fingerprint: '{{ foreach.item.fingerprint }}',
          data: expect.objectContaining({
            rule_name: '{{ foreach.item.labels.alertname }}',
            message: '{{ foreach.item.annotations.summary }}',
            source_alert_url: '{{ foreach.item.generatorURL }}',
            priority: '{{ foreach.item.labels.severity }}',
            labels: '${{ foreach.item.labels }}',
          }),
        }),
        'on-failure': { continue: true },
      })
    );
  });

  it('maps the resolved status to inactive', () => {
    expect(renderAlertStatus('resolved')).toBe('inactive');
  });

  it.each(['firing', undefined])('maps the %s status to active', (status) => {
    expect(renderAlertStatus(status)).toBe('active');
  });

  describe('timestamp', () => {
    const startsAt = '2026-12-22T10:00:00.123Z';
    const endsAt = '2026-12-22T10:05:00.456Z';

    it('uses startsAt for a firing alert, ignoring the zero-value endsAt', () => {
      expect(renderTimestamp({ status: 'firing', startsAt, endsAt: '0001-01-01T00:00:00Z' })).toBe(
        startsAt
      );
    });

    it('uses endsAt for a resolved alert', () => {
      expect(renderTimestamp({ status: 'resolved', startsAt, endsAt })).toBe(endsAt);
    });

    it('normalizes an offset timestamp to UTC', () => {
      expect(renderTimestamp({ status: 'firing', startsAt: '2026-12-22T11:00:00.123+01:00' })).toBe(
        startsAt
      );
    });

    it('falls back to startsAt for a resolved alert without endsAt', () => {
      expect(renderTimestamp({ status: 'resolved', startsAt })).toBe(startsAt);
    });

    it('falls back to the current time when the alert has no timestamps', () => {
      expect(Date.parse(renderTimestamp({ status: 'firing' }))).toBeCloseTo(Date.now(), -4);
    });
  });
});

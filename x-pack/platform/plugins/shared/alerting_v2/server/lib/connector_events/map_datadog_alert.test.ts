/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createWorkflowLiquidEngine } from '@kbn/workflows';
import type { DatadogAlertBody } from './datadog_alert_topic';
import { hasDatadogAlertIdentity, mapDatadogAlert } from './map_datadog_alert';

// Templates of the removed `system-datadog-alert-translation` managed workflow.
// The mapping must render the same values so existing alert fingerprints stay stable.
const LEGACY_FINGERPRINT_TEMPLATE = '{{ event.body.monitor_id }}:{{ event.body.scopes }}';
const LEGACY_ALERT_STATUS_TEMPLATE =
  '{% assign transition_prefix = event.body.alert_transition | slice: 0, 9 %}{% if transition_prefix == "Recovered" %}inactive{% else %}active{% endif %}';

const renderLegacy = (template: string, body: DatadogAlertBody): string =>
  createWorkflowLiquidEngine().parseAndRenderSync(template, { event: { body } });

const triggeredBody: DatadogAlertBody = {
  monitor_id: 12345,
  scopes: 'host:web-1,env:prod',
  title: '[Triggered] CPU high on web-1',
  alert_transition: 'Triggered',
  message: 'CPU above 90%',
  url: 'https://app.datadoghq.com/monitors/12345',
  severity: 'P1',
  tags: 'env:prod,team:web',
  alert_type: 'error',
  alert_query: 'avg(last_5m):avg:system.cpu.user{*} > 90',
  event_type: 'query_alert_monitor',
  id: '7890',
};

describe('mapDatadogAlert', () => {
  it('maps a triggered Datadog alert to an active alert event', () => {
    expect(mapDatadogAlert(triggeredBody)).toEqual({
      source: 'datadog',
      fingerprint: '12345:host:web-1,env:prod',
      alert_status: 'active',
      data: {
        rule_name: '[Triggered] CPU high on web-1',
        monitor_id: '12345',
        transition: 'Triggered',
        message: 'CPU above 90%',
        source_alert_url: 'https://app.datadoghq.com/monitors/12345',
        priority: 'P1',
        tags: 'env:prod,team:web',
        alert_type: 'error',
        alert_query: 'avg(last_5m):avg:system.cpu.user{*} > 90',
        event_type: 'query_alert_monitor',
        scopes: 'host:web-1,env:prod',
        event_id: '7890',
      },
    });
  });

  it.each(['Recovered', 'Recovered from Warn', 'Recovered from No Data'])(
    'maps the %s transition to inactive',
    (alertTransition) => {
      expect(mapDatadogAlert({ ...triggeredBody, alert_transition: alertTransition })).toEqual(
        expect.objectContaining({ alert_status: 'inactive' })
      );
    }
  );

  it.each(['Triggered', 'Warn', 'No Data', 'Re-Triggered'])(
    'maps the %s transition to active',
    (alertTransition) => {
      expect(mapDatadogAlert({ ...triggeredBody, alert_transition: alertTransition })).toEqual(
        expect.objectContaining({ alert_status: 'active' })
      );
    }
  );

  it('renders missing fields as empty strings', () => {
    const { data } = mapDatadogAlert({ monitor_id: 1, scopes: 'host:a' });

    expect(data).toEqual(expect.objectContaining({ rule_name: '', message: '', tags: '' }));
  });

  describe('parity with the removed managed workflow templates', () => {
    it.each<[string, DatadogAlertBody]>([
      ['string scopes', triggeredBody],
      ['array scopes', { ...triggeredBody, scopes: ['host:web-1', 'env:prod'] }],
      ['numeric scopes', { ...triggeredBody, scopes: 42 }],
      ['boolean scopes', { ...triggeredBody, scopes: true }],
      ['string monitor id', { ...triggeredBody, monitor_id: 'abc' }],
    ])('renders the same fingerprint for %s', (_name, body) => {
      expect(mapDatadogAlert(body).fingerprint).toBe(
        renderLegacy(LEGACY_FINGERPRINT_TEMPLATE, body)
      );
    });

    it.each(['Triggered', 'Recovered', 'Recovered from Warn', 'Warn', ''])(
      'renders the same alert status for transition "%s"',
      (alertTransition) => {
        const body = { ...triggeredBody, alert_transition: alertTransition };
        expect(mapDatadogAlert(body).alert_status).toBe(
          renderLegacy(LEGACY_ALERT_STATUS_TEMPLATE, body)
        );
      }
    );
  });
});

describe('hasDatadogAlertIdentity', () => {
  it('is true when monitor id and scopes are present', () => {
    expect(hasDatadogAlertIdentity({ monitor_id: 1, scopes: 'host:a' })).toBe(true);
  });

  it.each<[string, DatadogAlertBody]>([
    ['monitor id', { scopes: 'host:a' }],
    ['scopes', { monitor_id: 1 }],
    ['null scopes', { monitor_id: 1, scopes: null }],
  ])('is false without %s', (_name, body) => {
    expect(hasDatadogAlertIdentity(body)).toBe(false);
  });
});

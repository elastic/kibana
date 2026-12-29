/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { datadogEventMapper } from './datadog_event_mapper';

const webhookBody = {
  id: '1234567890',
  title: '[Triggered on {host:web-1}] CPU is high',
  message: 'CPU above 90%',
  url: 'https://app.datadoghq.com/monitors/42',
  severity: 'P2',
  tags: 'env:prod,team:sre',
  alert_type: 'error',
  alert_query: 'avg(last_5m):avg:system.cpu.user{*} > 90',
  event_type: 'query_alert_monitor',
  alert_transition: 'Triggered',
  monitor_id: '42',
  scopes: 'host:web-1',
};

const eventData = (body: Record<string, unknown>) => ({ body });

const options = { externalSourceId: 'source-1' };

describe('datadogEventMapper', () => {
  describe('toAlert', () => {
    it('maps a triggered monitor to an active alert event', () => {
      expect(datadogEventMapper.toAlert(eventData(webhookBody), options)).toEqual({
        ok: true,
        event: {
          source: 'datadog',
          fingerprint: 'source-1:42:host:web-1',
          alert_status: 'active',
          data: {
            rule_name: '[Triggered on {host:web-1}] CPU is high',
            monitor_id: '42',
            transition: 'Triggered',
            message: 'CPU above 90%',
            source_alert_url: 'https://app.datadoghq.com/monitors/42',
            priority: 'P2',
            tags: 'env:prod,team:sre',
            alert_type: 'error',
            alert_query: 'avg(last_5m):avg:system.cpu.user{*} > 90',
            event_type: 'query_alert_monitor',
            scopes: 'host:web-1',
            event_id: '1234567890',
          },
        },
      });
    });

    it.each(['Recovered', 'Recovered from Warn'])(
      'maps the %s transition to an inactive alert event',
      (alertTransition) => {
        const result = datadogEventMapper.toAlert(
          eventData({ ...webhookBody, alert_transition: alertTransition }),
          options
        );

        expect(result.ok && result.event.alert_status).toBe('inactive');
      }
    );

    it.each(['Triggered', 'Warn', 'No Data', 'recovered', ''])(
      'maps the %j transition to an active alert event',
      (alertTransition) => {
        const result = datadogEventMapper.toAlert(
          eventData({ ...webhookBody, alert_transition: alertTransition }),
          options
        );

        expect(result.ok && result.event.alert_status).toBe('active');
      }
    );

    it('writes missing optional fields as empty strings', () => {
      const result = datadogEventMapper.toAlert(
        eventData({ monitor_id: '42', scopes: 'a' }),
        options
      );

      expect(result).toEqual({
        ok: true,
        event: {
          source: 'datadog',
          fingerprint: 'source-1:42:a',
          alert_status: 'active',
          data: {
            rule_name: '',
            monitor_id: '42',
            transition: '',
            message: '',
            source_alert_url: '',
            priority: '',
            tags: '',
            alert_type: '',
            alert_query: '',
            event_type: '',
            scopes: 'a',
            event_id: '',
          },
        },
      });
    });

    it('coerces non-string values to strings', () => {
      const result = datadogEventMapper.toAlert(
        eventData({ ...webhookBody, monitor_id: 42, scopes: ['host:a', 'host:b'], id: 7 }),
        options
      );

      expect(result.ok && result.event.fingerprint).toBe('source-1:42:host:a,host:b');
      expect(result.ok && result.event.data).toMatchObject({
        monitor_id: '42',
        scopes: 'host:a,host:b',
        event_id: '7',
      });
    });

    it('writes the routing tags of the source as routing.tags', () => {
      const result = datadogEventMapper.toAlert(eventData(webhookBody), {
        ...options,
        routingTags: ['prod', 'datadog'],
      });

      expect(result.ok && result.event.routing).toEqual({ tags: ['prod', 'datadog'] });
    });

    it('leaves routing unset without routing tags', () => {
      const withoutTags = datadogEventMapper.toAlert(eventData(webhookBody), options);
      const withEmptyTags = datadogEventMapper.toAlert(eventData(webhookBody), {
        ...options,
        routingTags: [],
      });

      expect(withoutTags.ok && 'routing' in withoutTags.event).toBe(false);
      expect(withEmptyTags.ok && 'routing' in withEmptyTags.event).toBe(false);
    });

    it.each([
      ['monitor_id', { ...webhookBody, monitor_id: undefined }],
      ['monitor_id', { ...webhookBody, monitor_id: null }],
      ['scopes', { ...webhookBody, scopes: undefined }],
      ['scopes', { ...webhookBody, scopes: null }],
    ])('rejects a body without %s', (_field, body) => {
      expect(datadogEventMapper.toAlert(eventData(body), options)).toMatchObject({
        ok: false,
        reason: 'missing_identity',
      });
    });

    it.each([
      [undefined],
      [null],
      ['text'],
      [42],
      [{ body: 'text' }],
      [{ body: ['a'] }],
      [{ body: null }],
    ])('rejects event data %j that has no body object', (data) => {
      expect(datadogEventMapper.toAlert(data, options)).toMatchObject({
        ok: false,
        reason: 'invalid_payload',
      });
    });
  });

  it('keeps the series of two external sources apart for the same monitor', () => {
    const first = datadogEventMapper.toAlert(eventData(webhookBody), options);
    const second = datadogEventMapper.toAlert(eventData(webhookBody), {
      externalSourceId: 'source-2',
    });

    expect(first.ok && first.event.fingerprint).toBe('source-1:42:host:web-1');
    expect(second.ok && second.event.fingerprint).toBe('source-2:42:host:web-1');
  });

  describe('toSignal', () => {
    it('maps a triggered monitor to a breached signal event', () => {
      expect(datadogEventMapper.toSignal(eventData(webhookBody), options)).toEqual({
        ok: true,
        event: {
          source: 'datadog',
          fingerprint: 'source-1:42:host:web-1',
          status: 'breached',
          data: expect.objectContaining({ monitor_id: '42', scopes: 'host:web-1' }),
        },
      });
    });

    it.each(['Recovered', 'Recovered from Warn'])(
      'maps the %s transition to a recovered signal event',
      (alertTransition) => {
        const result = datadogEventMapper.toSignal(
          eventData({ ...webhookBody, alert_transition: alertTransition }),
          options
        );

        expect(result.ok && result.event.status).toBe('recovered');
      }
    );

    it('does not set an alert status or routing on a signal event', () => {
      const result = datadogEventMapper.toSignal(eventData(webhookBody), options);

      expect(result.ok && 'alert_status' in result.event).toBe(false);
      expect(result.ok && 'routing' in result.event).toBe(false);
    });

    it('uses the same data as the alert event', () => {
      const alert = datadogEventMapper.toAlert(eventData(webhookBody), options);
      const signal = datadogEventMapper.toSignal(eventData(webhookBody), options);

      expect(alert.ok && signal.ok && signal.event.data).toEqual(alert.ok && alert.event.data);
    });

    it('rejects a body without an identity', () => {
      expect(
        datadogEventMapper.toSignal(eventData({ ...webhookBody, scopes: undefined }), options)
      ).toMatchObject({ ok: false, reason: 'missing_identity' });
    });

    it('rejects event data that has no body object', () => {
      expect(datadogEventMapper.toSignal({ body: 'text' }, options)).toMatchObject({
        ok: false,
        reason: 'invalid_payload',
      });
    });
  });
});

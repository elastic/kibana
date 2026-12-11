/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PubSubEvent, PubSubSetup, PubSubSubscription } from '@kbn/core/server';
import { ALERTING_LOG_CODES } from '../errors/error_codes';
import type { AlertEventsClientApi } from '../../types';
import { createLoggerService } from '../services/logger_service/logger_service.mock';
import { datadogAlertTopic, type DatadogAlertBusData } from './datadog_alert_topic';
import {
  DATADOG_ALERT_CONSUMER,
  registerDatadogAlertSubscriber,
} from './register_datadog_alert_subscriber';

const busEvent = (data: Partial<DatadogAlertBusData>): PubSubEvent<DatadogAlertBusData> => ({
  id: 'event-1',
  topic: datadogAlertTopic.name,
  acceptedAt: '2026-12-03T00:00:00.000Z',
  data: {
    body: { monitor_id: 12345, scopes: 'host:web-1', alert_transition: 'Triggered' },
    connectorId: 'connector-1',
    connectorTypeId: '.datadog',
    spaceId: 'team-a',
    ...data,
  },
});

const setup = () => {
  const subscribe = jest.fn();
  const pubsub = { subscribe, registerTopic: jest.fn() } as unknown as PubSubSetup;
  const { loggerService } = createLoggerService();
  const errorSpy = jest.spyOn(loggerService, 'error');
  const client = { createAlertEvent: jest.fn().mockResolvedValue({}) };
  const getAlertEventsClientInSpace = jest
    .fn()
    .mockResolvedValue(client as unknown as AlertEventsClientApi);

  registerDatadogAlertSubscriber({ pubsub, logger: loggerService, getAlertEventsClientInSpace });

  const subscription: PubSubSubscription<DatadogAlertBusData> = subscribe.mock.calls[0][1];
  return { subscribe, subscription, client, getAlertEventsClientInSpace, errorSpy };
};

describe('registerDatadogAlertSubscriber', () => {
  it('subscribes to the Datadog alert topic', () => {
    const { subscribe, subscription } = setup();

    expect(subscribe).toHaveBeenCalledWith(datadogAlertTopic, expect.any(Object));
    expect(datadogAlertTopic.name).toBe('connectors.datadog.alert');
    expect(subscription.consumer).toBe(DATADOG_ALERT_CONSUMER);
  });

  it('creates the mapped alert event in the connector space', async () => {
    const { subscription, client, getAlertEventsClientInSpace } = setup();

    await subscription.handler(busEvent({}));

    expect(getAlertEventsClientInSpace).toHaveBeenCalledWith('team-a');
    expect(client.createAlertEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'datadog',
        fingerprint: '12345:host:web-1',
        alert_status: 'active',
      })
    );
  });

  it('skips events without a monitor identity', async () => {
    const { subscription, getAlertEventsClientInSpace } = setup();

    await subscription.handler(busEvent({ body: { monitor_id: 12345 } }));

    expect(getAlertEventsClientInSpace).not.toHaveBeenCalled();
  });

  it('logs and swallows write failures', async () => {
    const { subscription, client, errorSpy } = setup();
    const error = new Error('boom');
    client.createAlertEvent.mockRejectedValue(error);

    await expect(subscription.handler(busEvent({}))).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        error,
        code: ALERTING_LOG_CODES.EVENTS_DATADOG_ALERT_SUBSCRIBER_FAILED,
        labels: { space_id: 'team-a', connector_id: 'connector-1' },
      })
    );
  });
});

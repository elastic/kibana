/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERTING_V2_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/alerting-v2-constants';
import type { ExternalSourceResponse } from '@kbn/alerting-v2-schemas';
import type { ConnectorEventHubFields } from '@kbn/connector-topics';
import { AlertEventsClient } from '../alert_events_client';
import { ALERTING_LOG_CODES } from '../errors/error_codes';
import { createMockAlertStatusChangedEventPublisher } from '../events/alert_status_changed_event_publisher/alert_status_changed_event_publisher.mock';
import { ExternalSourceClient } from '../external_source_client';
import { createExternalSourceConnectorServiceMock } from '../services/external_source_connector_service/external_source_connector_service.mock';
import { createExternalSourceSavedObjectServiceMock } from '../services/external_source_saved_object_service/external_source_saved_object_service.mock';
import { createLoggerService } from '../services/logger_service/logger_service.mock';
import { createSettingsService } from '../services/settings_service/settings_service.mock';
import { createQueryService } from '../services/query_service/query_service.mock';
import { createMockResourceManager } from '../services/resource_service/resource_manager.mock';
import { createMockStorageServiceContract } from '../services/storage_service/storage_service.mock';
import { createUserService } from '../services/user_service/user_service.mock';
import {
  ExternalSourceEventSubscriber,
  type ExternalSourceEventClientsLender,
} from './external_source_event_subscriber';
const CONNECTOR_ID = 'datadog-connector-1';

const createExternalSource = (
  overrides: Partial<ExternalSourceResponse> = {}
): ExternalSourceResponse => ({
  id: 'source-1',
  type: 'datadog',
  kind: 'alert',
  metadata: { name: 'Datadog' },
  connector_id: CONNECTOR_ID,
  version: 1,
  created_by: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_by: null,
  updated_at: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const createEvent = (
  overrides: Partial<ConnectorEventHubFields> & { body?: Record<string, unknown> } = {}
) => ({
  connectorId: CONNECTOR_ID,
  connectorTypeId: '.datadog',
  spaceId: 'default',
  body: {
    monitor_id: 123,
    scopes: 'host:web-1',
    alert_transition: 'Triggered',
    title: 'High CPU',
  },
  ...overrides,
});

const setup = ({
  sources = [createExternalSource()],
  enabled = true,
}: { sources?: ExternalSourceResponse[]; enabled?: boolean } = {}) => {
  const { loggerService, mockLogger } = createLoggerService();

  const { settingsService, mockSpaceUiSettingsClient } = createSettingsService();
  mockSpaceUiSettingsClient.get.mockResolvedValue(enabled);

  const externalSourceClient = new ExternalSourceClient(
    createExternalSourceSavedObjectServiceMock(),
    createUserService().userService,
    createExternalSourceConnectorServiceMock(),
    loggerService
  );
  const findExternalSources = jest
    .spyOn(externalSourceClient, 'findExternalSources')
    .mockResolvedValue({ items: sources, total: sources.length, page: 1, per_page: 2 });

  const alertEventsClient = new AlertEventsClient(
    createMockStorageServiceContract(),
    createQueryService().queryService,
    'default',
    createMockResourceManager(),
    createMockAlertStatusChangedEventPublisher(),
    loggerService
  );
  const createAlertEvent = jest
    .spyOn(alertEventsClient, 'createAlertEvent')
    .mockResolvedValue({ group_hash: 'hash', alert_id: 'alert-1' });
  const createSignalEvent = jest
    .spyOn(alertEventsClient, 'createSignalEvent')
    .mockResolvedValue({ group_hash: 'hash' });

  const lentSpaces: string[] = [];
  const clientsProvider: ExternalSourceEventClientsLender = {
    withClientsInSpace: async (spaceId, fn) => {
      lentSpaces.push(spaceId);
      return fn({
        settingsService,
        externalSourceClient,
        getAlertEventsClient: () => alertEventsClient,
      });
    },
  };

  const subscriber = new ExternalSourceEventSubscriber(clientsProvider, loggerService);

  return {
    subscriber,
    mockLogger,
    mockSpaceUiSettingsClient,
    lentSpaces,
    findExternalSources,
    createAlertEvent,
    createSignalEvent,
  };
};

describe('ExternalSourceEventSubscriber', () => {
  it('looks the external source up by connector and type in the space of the event', async () => {
    const { subscriber, lentSpaces, findExternalSources } = setup();

    await subscriber.handle({ type: 'datadog', event: createEvent({ spaceId: 'space-a' }) });

    expect(lentSpaces).toEqual(['space-a']);
    expect(findExternalSources).toHaveBeenCalledWith({
      connectorId: CONNECTOR_ID,
      type: 'datadog',
      perPage: 2,
    });
  });

  it('reads the experimental features setting of the space of the event', async () => {
    const { subscriber, mockSpaceUiSettingsClient } = setup();

    await subscriber.handle({ type: 'datadog', event: createEvent({ spaceId: 'space-a' }) });

    expect(mockSpaceUiSettingsClient.get).toHaveBeenCalledWith(
      ALERTING_V2_EXPERIMENTAL_FEATURES_SETTING_ID
    );
  });

  it('ignores the event without looking anything up when the space has them off', async () => {
    const { subscriber, mockLogger, findExternalSources, createAlertEvent } = setup({
      enabled: false,
    });

    await subscriber.handle({ type: 'datadog', event: createEvent() });

    expect(findExternalSources).not.toHaveBeenCalled();
    expect(createAlertEvent).not.toHaveBeenCalled();
    expect(mockLogger.debug).toHaveBeenCalledTimes(1);
    expect(mockLogger.warn).not.toHaveBeenCalled();
    expect(mockLogger.error).not.toHaveBeenCalled();
  });

  it('writes an alert event for a source of kind alert, with its routing tags', async () => {
    const { subscriber, createAlertEvent, createSignalEvent } = setup({
      sources: [
        createExternalSource({
          kind: 'alert',
          metadata: { name: 'Datadog', routing_tags: ['team-a'] },
        }),
      ],
    });

    await subscriber.handle({ type: 'datadog', event: createEvent() });

    expect(createSignalEvent).not.toHaveBeenCalled();
    expect(createAlertEvent).toHaveBeenCalledTimes(1);
    expect(createAlertEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'datadog',
        fingerprint: 'source-1:123:host:web-1',
        alert_status: 'active',
        routing: { tags: ['team-a'] },
      })
    );
  });

  it('writes a signal event for a source of kind signal', async () => {
    const { subscriber, createAlertEvent, createSignalEvent } = setup({
      sources: [createExternalSource({ kind: 'signal' })],
    });

    await subscriber.handle({ type: 'datadog', event: createEvent() });

    expect(createAlertEvent).not.toHaveBeenCalled();
    expect(createSignalEvent).toHaveBeenCalledTimes(1);
    expect(createSignalEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'datadog',
        fingerprint: 'source-1:123:host:web-1',
        status: 'breached',
      })
    );
  });

  it('ignores an event for a connector with no external source', async () => {
    const { subscriber, mockLogger, createAlertEvent, createSignalEvent } = setup({ sources: [] });

    await subscriber.handle({ type: 'datadog', event: createEvent() });

    expect(createAlertEvent).not.toHaveBeenCalled();
    expect(createSignalEvent).not.toHaveBeenCalled();
    expect(mockLogger.debug).toHaveBeenCalledTimes(1);
    expect(mockLogger.warn).not.toHaveBeenCalled();
    expect(mockLogger.error).not.toHaveBeenCalled();
  });

  it('writes through the first external source and warns when several use the connector', async () => {
    const { subscriber, mockLogger, createAlertEvent } = setup({
      sources: [createExternalSource({ id: 'source-1' }), createExternalSource({ id: 'source-2' })],
    });

    await subscriber.handle({ type: 'datadog', event: createEvent() });

    expect(createAlertEvent).toHaveBeenCalledTimes(1);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        labels: expect.objectContaining({
          code: ALERTING_LOG_CODES.EXTERNAL_SOURCE_DUPLICATE_FOR_CONNECTOR_DEGRADED,
          connector_id: CONNECTOR_ID,
          external_source_id: 'source-1',
        }),
      })
    );
  });

  it.each([
    ['alert', { kind: 'alert' as const }],
    ['signal', { kind: 'signal' as const }],
  ])(
    'skips an event without a webhook body for a source of kind %s and warns',
    async (_kind, overrides) => {
      const { subscriber, mockLogger, createAlertEvent, createSignalEvent } = setup({
        sources: [createExternalSource(overrides)],
      });

      await subscriber.handle({
        type: 'datadog',
        event: { connectorId: CONNECTOR_ID, connectorTypeId: '.datadog', spaceId: 'default' },
      });

      expect(createAlertEvent).not.toHaveBeenCalled();
      expect(createSignalEvent).not.toHaveBeenCalled();
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({
          labels: expect.objectContaining({
            code: ALERTING_LOG_CODES.EXTERNAL_SOURCE_EVENT_SKIPPED,
            external_source_id: 'source-1',
            space_id: 'default',
          }),
        })
      );
    }
  );

  it('skips an event without a monitor identity and warns', async () => {
    const { subscriber, mockLogger, createAlertEvent } = setup();

    await subscriber.handle({
      type: 'datadog',
      event: createEvent({ body: { alert_transition: 'Triggered', title: 'High CPU' } }),
    });

    expect(createAlertEvent).not.toHaveBeenCalled();
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        labels: expect.objectContaining({
          code: ALERTING_LOG_CODES.EXTERNAL_SOURCE_EVENT_SKIPPED,
        }),
      })
    );
  });

  it('logs an error and does not throw when the external source lookup fails', async () => {
    const { subscriber, mockLogger, findExternalSources, createAlertEvent } = setup();
    findExternalSources.mockRejectedValue(new Error('lookup failed'));

    await expect(
      subscriber.handle({ type: 'datadog', event: createEvent() })
    ).resolves.toBeUndefined();

    expect(createAlertEvent).not.toHaveBeenCalled();
    expect(mockLogger.error).toHaveBeenCalledWith(
      'lookup failed',
      expect.objectContaining({
        labels: expect.objectContaining({
          code: ALERTING_LOG_CODES.EXTERNAL_SOURCE_EVENT_FAILED,
          connector_id: CONNECTOR_ID,
          space_id: 'default',
        }),
      })
    );
  });

  it('logs an error and does not throw when writing the event fails', async () => {
    const { subscriber, mockLogger, createAlertEvent } = setup();
    createAlertEvent.mockRejectedValue(new Error('write failed'));

    await expect(
      subscriber.handle({ type: 'datadog', event: createEvent() })
    ).resolves.toBeUndefined();

    expect(mockLogger.error).toHaveBeenCalledWith(
      'write failed',
      expect.objectContaining({
        labels: expect.objectContaining({
          code: ALERTING_LOG_CODES.EXTERNAL_SOURCE_EVENT_FAILED,
        }),
      })
    );
  });

  it('logs an error and does not look anything up when the space id is invalid', async () => {
    const { subscriber, mockLogger, lentSpaces, findExternalSources } = setup();

    await expect(
      subscriber.handle({ type: 'datadog', event: createEvent({ spaceId: 'Not A Space' }) })
    ).resolves.toBeUndefined();

    expect(lentSpaces).toEqual([]);
    expect(findExternalSources).not.toHaveBeenCalled();
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
  });
});

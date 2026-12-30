/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Container, type ServiceIdentifier } from 'inversify';
import { Scope, type ScopedContainer } from '@kbn/core-di';
import { Request } from '@kbn/core-di-server';
import { coreMock } from '@kbn/core/server/mocks';
import { DEFAULT_SPACE_ID, asSpaceId } from '@kbn/core-spaces-common';
import { uiSettingsServiceMock } from '@kbn/core-ui-settings-server-mocks';
import { spacesMock } from '@kbn/spaces-plugin/server/mocks';
import { EXTERNAL_SOURCE_SAVED_OBJECT_TYPE } from '../../saved_objects';
import { AlertEventsClient } from '../alert_events_client';
import { ALERTING_LOG_CODES } from '../errors/error_codes';
import { createMockAlertStatusChangedEventPublisher } from '../events/alert_status_changed_event_publisher/alert_status_changed_event_publisher.mock';
import type { EventOriginActor } from '../event_origin/origin_schemas';
import { EventOriginActorToken } from '../event_origin/token';
import { ExternalSourceClient } from '../external_source_client';
import { createExternalSourceConnectorServiceMock } from '../services/external_source_connector_service/external_source_connector_service.mock';
import { SpaceUiSettingsClientToken } from '../../settings/tokens';
import { SettingsService } from '../services/settings_service/settings_service';
import { createSettingsService } from '../services/settings_service/settings_service.mock';
import { createExternalSourceSavedObjectServiceMock } from '../services/external_source_saved_object_service/external_source_saved_object_service.mock';
import { ExternalSourceSavedObjectsClientToken } from '../services/external_source_saved_object_service/tokens';
import { createLoggerService } from '../services/logger_service/logger_service.mock';
import { createQueryService } from '../services/query_service/query_service.mock';
import { createMockResourceManager } from '../services/resource_service/resource_manager.mock';
import { createSpacesServiceMock } from '../services/spaces_service/spaces_service.mock';
import { RequestSpaceIdToken } from '../services/spaces_service/tokens';
import { createMockStorageServiceContract } from '../services/storage_service/storage_service.mock';
import { createUserService } from '../services/user_service/user_service.mock';
import { ExternalSourceEventClientsProvider } from './external_source_event_clients_provider';

interface ScopeSnapshot {
  spaceId: string;
  origin: EventOriginActor;
  headers: Record<string, unknown>;
  soClient: unknown;
  uiSettingsClient: unknown;
}

const setup = ({ releaseFails = false }: { releaseFails?: boolean } = {}) => {
  const savedObjects = coreMock.createStart().savedObjects;
  const internalSoClient = savedObjects.getUnsafeInternalClient();
  const namespacedSoClient = savedObjects.getUnsafeInternalClient();
  jest.mocked(internalSoClient.asScopedToNamespace).mockReturnValue(namespacedSoClient);
  savedObjects.getUnsafeInternalClient.mockReturnValue(internalSoClient);
  savedObjects.getUnsafeInternalClient.mockClear();

  const uiSettings = uiSettingsServiceMock.createStartContract();
  const spaceUiSettingsClient = uiSettingsServiceMock.createClient();
  uiSettings.asScopedToClient.mockReturnValue(spaceUiSettingsClient);

  const spaces = spacesMock.createStart();
  spaces.spacesService.spaceIdToNamespace.mockImplementation((spaceId: string) =>
    spaceId === 'default' ? undefined : spaceId
  );
  const { spacesService } = createSpacesServiceMock(spaces);

  const snapshots: ScopeSnapshot[] = [];
  const scopes: Container[] = [];
  const alertEventsClientSpaces: string[] = [];
  const { loggerService, mockLogger } = createLoggerService();

  const pluginContainer = new Container();
  pluginContainer.bind(Scope).toDynamicValue((): ScopedContainer => {
    const container = new Container();
    const scope = Object.assign(container, {
      expose: <T>(serviceIdentifier: ServiceIdentifier<T>) => container.bind(serviceIdentifier),
      dispose: jest.fn(),
    });
    const unbind = jest.spyOn(scope, 'unbindAllAsync');
    if (releaseFails) {
      unbind.mockRejectedValue(new Error('release failed'));
    }
    scopes.push(scope);
    scope.bind(ExternalSourceClient).toDynamicValue(({ get }) => {
      snapshots.push({
        spaceId: get(RequestSpaceIdToken),
        origin: get(EventOriginActorToken),
        headers: get(Request).headers,
        soClient: get(ExternalSourceSavedObjectsClientToken),
        uiSettingsClient: get(SpaceUiSettingsClientToken),
      });
      return new ExternalSourceClient(
        createExternalSourceSavedObjectServiceMock(),
        createUserService().userService,
        createExternalSourceConnectorServiceMock(),
        loggerService
      );
    });
    scope.bind(SettingsService).toDynamicValue(() => createSettingsService().settingsService);
    scope.bind(AlertEventsClient).toDynamicValue(({ get }) => {
      const spaceId = get(RequestSpaceIdToken);
      alertEventsClientSpaces.push(spaceId);
      return new AlertEventsClient(
        createMockStorageServiceContract(),
        createQueryService().queryService,
        spaceId,
        createMockResourceManager(),
        createMockAlertStatusChangedEventPublisher(),
        loggerService
      );
    });
    return scope;
  });

  const injection = {
    fork: jest.fn(),
    getContainer: jest.fn(() => pluginContainer),
  };

  const provider = new ExternalSourceEventClientsProvider(
    injection,
    savedObjects,
    uiSettings,
    spacesService,
    loggerService
  );

  return {
    provider,
    savedObjects,
    uiSettings,
    spaceUiSettingsClient,
    mockLogger,
    snapshots,
    scopes,
    alertEventsClientSpaces,
    internalSoClient,
    namespacedSoClient,
  };
};

describe('ExternalSourceEventClientsProvider', () => {
  it('runs in the default space as the internal user with the root internal client', async () => {
    const {
      provider,
      savedObjects,
      uiSettings,
      spaceUiSettingsClient,
      snapshots,
      internalSoClient,
    } = setup();

    await provider.withClientsInSpace(DEFAULT_SPACE_ID, async ({ externalSourceClient }) => {
      expect(externalSourceClient).toBeInstanceOf(ExternalSourceClient);
    });

    expect(savedObjects.getUnsafeInternalClient).toHaveBeenCalledWith({
      includedHiddenTypes: [EXTERNAL_SOURCE_SAVED_OBJECT_TYPE],
    });
    expect(uiSettings.asScopedToClient).toHaveBeenCalledWith(internalSoClient);
    expect(snapshots).toEqual([
      {
        spaceId: 'default',
        origin: 'internal',
        headers: {},
        soClient: internalSoClient,
        uiSettingsClient: spaceUiSettingsClient,
      },
    ]);
  });

  it('points the saved objects client at the namespace of another space', async () => {
    const {
      provider,
      uiSettings,
      spaceUiSettingsClient,
      snapshots,
      internalSoClient,
      namespacedSoClient,
    } = setup();

    await provider.withClientsInSpace(asSpaceId('space-a'), async ({ externalSourceClient }) => {
      expect(externalSourceClient).toBeInstanceOf(ExternalSourceClient);
    });

    expect(internalSoClient.asScopedToNamespace).toHaveBeenCalledWith('space-a');
    expect(uiSettings.asScopedToClient).toHaveBeenCalledWith(namespacedSoClient);
    expect(snapshots).toEqual([
      {
        spaceId: 'space-a',
        origin: 'internal',
        headers: {},
        soClient: namespacedSoClient,
        uiSettingsClient: spaceUiSettingsClient,
      },
    ]);
  });

  it('builds the alert events client in the space only when it is asked for', async () => {
    const { provider, alertEventsClientSpaces } = setup();

    await provider.withClientsInSpace(asSpaceId('space-a'), async () => undefined);
    expect(alertEventsClientSpaces).toEqual([]);

    await provider.withClientsInSpace(asSpaceId('space-a'), async ({ getAlertEventsClient }) => {
      expect(getAlertEventsClient()).toBeInstanceOf(AlertEventsClient);
    });
    expect(alertEventsClientSpaces).toEqual(['space-a']);
  });

  it('builds the alert events client once per call however often it is asked for', async () => {
    const { provider, alertEventsClientSpaces } = setup();

    await provider.withClientsInSpace(asSpaceId('space-a'), async ({ getAlertEventsClient }) => {
      expect(getAlertEventsClient()).toBe(getAlertEventsClient());
    });

    expect(alertEventsClientSpaces).toEqual(['space-a']);
  });

  it('returns the result of the callback and releases the scope once', async () => {
    const { provider, scopes } = setup();

    const result = await provider.withClientsInSpace(DEFAULT_SPACE_ID, async () => 'done');

    expect(result).toBe('done');
    expect(scopes).toHaveLength(1);
    expect(scopes[0].unbindAllAsync).toHaveBeenCalledTimes(1);
  });

  it('releases the scope and rethrows when the callback fails', async () => {
    const { provider, scopes } = setup();

    await expect(
      provider.withClientsInSpace(DEFAULT_SPACE_ID, async () => {
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');

    expect(scopes[0].unbindAllAsync).toHaveBeenCalledTimes(1);
  });

  it('returns the result and warns when releasing the scope fails', async () => {
    const { provider, mockLogger } = setup({ releaseFails: true });

    const result = await provider.withClientsInSpace(asSpaceId('space-a'), async () => 'done');

    expect(result).toBe('done');
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        labels: expect.objectContaining({
          code: ALERTING_LOG_CODES.EXTERNAL_SOURCE_EVENT_SCOPE_RELEASE_FAILED,
          space_id: 'space-a',
        }),
      })
    );
  });
});

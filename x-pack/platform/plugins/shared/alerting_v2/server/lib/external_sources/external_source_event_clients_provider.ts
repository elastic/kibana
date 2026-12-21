/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  SavedObjectsClientContract,
  SavedObjectsServiceStart,
  UiSettingsServiceStart,
} from '@kbn/core/server';
import { CoreStart, Request } from '@kbn/core-di-server';
import { type CoreDiServiceStart } from '@kbn/core-di';
import { Global } from '@kbn/core-di-internal';
import type { SpaceId } from '@kbn/core-spaces-common';
import { inject, injectable } from 'inversify';
import { EXTERNAL_SOURCE_SAVED_OBJECT_TYPE } from '../../saved_objects';
import { AlertEventsClient } from '../alert_events_client';
import { ALERTING_LOG_CODES } from '../errors/error_codes';
import { EventOriginActorToken } from '../event_origin/token';
import { ExternalSourceClient } from '../external_source_client';
import { ExternalSourceSavedObjectsClientToken } from '../services/external_source_saved_object_service/tokens';
import { createInternalUserRequest } from '../internal_rules_client/internal_user_request';
import {
  LoggerServiceToken,
  type LoggerServiceContract,
} from '../services/logger_service/logger_service';
import {
  SettingsService,
  type SettingsServiceContract,
} from '../services/settings_service/settings_service';
import { RequestSpaceIdToken } from '../services/spaces_service/tokens';
import { SpacesService } from '../services/spaces_service/spaces_service';
import { SpaceUiSettingsClientToken } from '../../settings/tokens';

export interface ExternalSourceEventClients {
  /** Reads the alerting settings of the space, such as the experimental features setting. */
  readonly settingsService: SettingsServiceContract;
  /** Finds the external source that receives a connector's events. */
  readonly externalSourceClient: ExternalSourceClient;
  /**
   * Returns the client that writes the alert or signal. It is built on first use, so an event with
   * no matching external source never builds it.
   */
  readonly getAlertEventsClient: () => AlertEventsClient;
}

/**
 * Lends the clients a connector event needs, running as the internal user in the event's space.
 * Bus events carry no request, so each call forks a DI scope that binds an internal-user
 * request, the space and the `internal` actor, and points the external source saved objects
 * client and the space settings client at the space. The scope is released once `fn` settles, so
 * the clients must not be used after it.
 */
@injectable()
export class ExternalSourceEventClientsProvider {
  private readonly internalSavedObjectsClient: SavedObjectsClientContract;
  private readonly logger: LoggerServiceContract;

  constructor(
    @inject(CoreStart('injection')) private readonly injection: CoreDiServiceStart,
    @inject(CoreStart('savedObjects')) savedObjects: SavedObjectsServiceStart,
    @inject(CoreStart('uiSettings')) private readonly uiSettings: UiSettingsServiceStart,
    @inject(SpacesService) private readonly spacesService: SpacesService,
    @inject(LoggerServiceToken) loggerService: LoggerServiceContract
  ) {
    this.internalSavedObjectsClient = savedObjects.getUnsafeInternalClient({
      includedHiddenTypes: [EXTERNAL_SOURCE_SAVED_OBJECT_TYPE],
    });
    this.logger = loggerService.forSubsystem('events');
  }

  public async withClientsInSpace<T>(
    spaceId: SpaceId,
    fn: (clients: ExternalSourceEventClients) => Promise<T>
  ): Promise<T> {
    const scope = this.injection.fork();
    try {
      scope.bind(Request).toConstantValue(createInternalUserRequest(spaceId));
      scope.bind(Global).toConstantValue(Request);
      scope.bind(RequestSpaceIdToken).toConstantValue(spaceId);
      scope.bind(Global).toConstantValue(RequestSpaceIdToken);
      scope.bind(EventOriginActorToken).toConstantValue('internal');
      scope.bind(Global).toConstantValue(EventOriginActorToken);

      const namespace = this.spacesService.spaceIdToNamespace(spaceId);
      const spaceSavedObjectsClient = namespace
        ? this.internalSavedObjectsClient.asScopedToNamespace(namespace)
        : this.internalSavedObjectsClient;
      scope.bind(ExternalSourceSavedObjectsClientToken).toConstantValue(spaceSavedObjectsClient);
      scope
        .bind(SpaceUiSettingsClientToken)
        .toConstantValue(this.uiSettings.asScopedToClient(spaceSavedObjectsClient));

      return await fn({
        settingsService: scope.get(SettingsService),
        externalSourceClient: scope.get(ExternalSourceClient),
        getAlertEventsClient: () => scope.get(AlertEventsClient),
      });
    } finally {
      // A failed release must not fail an event that was already written.
      await scope.unbindAllAsync().catch((error) => {
        this.logger.warn({
          message: () =>
            `Failed to release the external source event clients scope for space ${spaceId}`,
          error,
          code: ALERTING_LOG_CODES.EXTERNAL_SOURCE_EVENT_SCOPE_RELEASE_FAILED,
          labels: { space_id: spaceId },
        });
      });
    }
  }
}

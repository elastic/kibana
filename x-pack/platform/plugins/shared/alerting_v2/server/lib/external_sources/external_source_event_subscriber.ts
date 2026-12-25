/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERTING_V2_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/alerting-v2-constants';
import type { ExternalSourceResponse, ExternalSourceType } from '@kbn/alerting-v2-schemas';
import type { ConnectorEventHubFields } from '@kbn/connector-topics';
import { asSpaceId } from '@kbn/core-spaces-common';
import { inject, injectable } from 'inversify';
import { ALERTING_LOG_CODES } from '../errors/error_codes';
import {
  LoggerServiceToken,
  type LoggerServiceContract,
} from '../services/logger_service/logger_service';
import type { ExternalSourceEventSkipReason } from './event_mapping/types';
import { EXTERNAL_SOURCE_EVENT_REGISTRY } from './external_source_event_registry';
import {
  ExternalSourceEventClientsProvider,
  type ExternalSourceEventClients,
} from './external_source_event_clients_provider';
export interface ExternalSourceEventClientsLender {
  withClientsInSpace: ExternalSourceEventClientsProvider['withClientsInSpace'];
}

/** Two are enough to tell one external source from several. */
const EXTERNAL_SOURCE_LOOKUP_PAGE_SIZE = 2;

/**
 * Turns a connector event into an alert or signal event, for the external source that uses the
 * connector. The external source's `kind` picks which one, and its `type` picks the mapper.
 *
 * Bus events carry no request, so the work runs as the internal user in the event's space. That
 * is safe for two reasons:
 * - Creating, updating or deleting an external source needs the same privilege as writing alerts
 *   (`alerts.write`), and an external source exists in one space only. So an external source in a
 *   space means a user with alert write access in that space set it up to receive alerts.
 * - What is written is decided by fixed mapping code and the external source, not by anything in
 *   the event except the field values.
 *
 * An event for a connector with no external source is ignored, as connectors can also feed
 * workflows.
 *
 * Only spaces with the experimental features setting get this path. Events of other spaces are
 * ignored.
 *
 * `handle` never throws. The bus delivers at most once, so a failed event is logged and dropped.
 */
@injectable()
export class ExternalSourceEventSubscriber {
  private readonly logger: LoggerServiceContract;

  constructor(
    @inject(ExternalSourceEventClientsProvider)
    private readonly clientsProvider: ExternalSourceEventClientsLender,
    @inject(LoggerServiceToken) loggerService: LoggerServiceContract
  ) {
    this.logger = loggerService.forSubsystem('events');
  }

  public async handle({
    type,
    event,
  }: {
    type: ExternalSourceType;
    event: ConnectorEventHubFields;
  }): Promise<void> {
    const { connectorId, spaceId } = event;

    try {
      await this.clientsProvider.withClientsInSpace(asSpaceId(spaceId), async (clients) => {
        const experimentalFeaturesEnabled = await clients.settingsService.get(
          ALERTING_V2_EXPERIMENTAL_FEATURES_SETTING_ID
        );
        if (!experimentalFeaturesEnabled) {
          this.logger.debug({
            message: () =>
              `Ignoring "${type}" event for connector "${connectorId}": experimental features are off in space "${spaceId}"`,
            labels: { connector_id: connectorId, space_id: spaceId },
          });
          return;
        }

        await this.write({ type, event, clients });
      });
    } catch (error) {
      this.logger.error({
        error,
        code: ALERTING_LOG_CODES.EXTERNAL_SOURCE_EVENT_FAILED,
        labels: { connector_id: connectorId, space_id: spaceId },
      });
    }
  }

  private async write({
    type,
    event,
    clients: { externalSourceClient, getAlertEventsClient },
  }: {
    type: ExternalSourceType;
    event: ConnectorEventHubFields;
    clients: ExternalSourceEventClients;
  }): Promise<void> {
    const { connectorId, spaceId } = event;
    const { items, total } = await externalSourceClient.findExternalSources({
      connectorId,
      type,
      perPage: EXTERNAL_SOURCE_LOOKUP_PAGE_SIZE,
    });

    const [externalSource] = items;
    if (!externalSource) {
      this.logger.debug({
        message: () =>
          `Ignoring "${type}" event for connector "${connectorId}": no external source uses it`,
        labels: { connector_id: connectorId, space_id: spaceId },
      });
      return;
    }

    if (total > 1) {
      this.logger.warn({
        message: () =>
          `Found ${total} "${type}" external sources for connector "${connectorId}" in space "${spaceId}"; using "${externalSource.id}"`,
        code: ALERTING_LOG_CODES.EXTERNAL_SOURCE_DUPLICATE_FOR_CONNECTOR_DEGRADED,
        labels: {
          connector_id: connectorId,
          space_id: spaceId,
          external_source_id: externalSource.id,
        },
      });
    }

    const { mapper } = EXTERNAL_SOURCE_EVENT_REGISTRY[type];

    if (externalSource.kind === 'signal') {
      const mapped = mapper.toSignal(event, { externalSourceId: externalSource.id });
      if (!mapped.ok) {
        this.logSkipped({ externalSource, reason: mapped.reason, message: mapped.message, event });
        return;
      }
      await getAlertEventsClient().createSignalEvent(mapped.event);
      return;
    }

    const mapped = mapper.toAlert(event, {
      externalSourceId: externalSource.id,
      routingTags: externalSource.metadata.routing_tags,
    });
    if (!mapped.ok) {
      this.logSkipped({ externalSource, reason: mapped.reason, message: mapped.message, event });
      return;
    }
    await getAlertEventsClient().createAlertEvent(mapped.event);
  }

  private logSkipped({
    externalSource,
    reason,
    message,
    event: { connectorId, spaceId },
  }: {
    externalSource: ExternalSourceResponse;
    reason: ExternalSourceEventSkipReason;
    message: string;
    event: ConnectorEventHubFields;
  }): void {
    this.logger.warn({
      message: () =>
        `Skipping "${externalSource.type}" event for external source "${externalSource.id}" (${reason}): ${message}`,
      code: ALERTING_LOG_CODES.EXTERNAL_SOURCE_EVENT_SKIPPED,
      labels: {
        connector_id: connectorId,
        space_id: spaceId,
        external_source_id: externalSource.id,
      },
    });
  }
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PubSubSetup } from '@kbn/core/server';
import { brandSpaceId, type SpaceId } from '@kbn/core-spaces-common';
import { ALERTING_LOG_CODES } from '../errors/error_codes';
import type { LoggerServiceContract } from '../services/logger_service/logger_service';
import type { AlertEventsClientApi } from '../../types';
import { datadogAlertTopic } from './datadog_alert_topic';
import { hasDatadogAlertIdentity, mapDatadogAlert } from './map_datadog_alert';

export const DATADOG_ALERT_CONSUMER = 'datadog-alert';

/**
 * Subscribes to accepted Datadog alerts on the event bus and writes each one as
 * an alert event in the connector's space. No privilege check runs: the event
 * carries no user, and the connector ingest token is the only gate.
 */
export const registerDatadogAlertSubscriber = ({
  pubsub,
  logger,
  getAlertEventsClientInSpace,
}: {
  pubsub: PubSubSetup;
  logger: LoggerServiceContract;
  getAlertEventsClientInSpace: (spaceId: SpaceId) => Promise<AlertEventsClientApi>;
}): void => {
  pubsub.subscribe(datadogAlertTopic, {
    consumer: DATADOG_ALERT_CONSUMER,
    handler: async ({ data: { body, spaceId, connectorId } }) => {
      if (!hasDatadogAlertIdentity(body)) {
        return;
      }

      try {
        const alertEvent = mapDatadogAlert(body);
        const client = await getAlertEventsClientInSpace(brandSpaceId(spaceId));
        await client.createAlertEvent(alertEvent);
      } catch (error) {
        logger.error({
          message: `Failed to create an alert event from a Datadog alert for connector ${connectorId}`,
          error,
          code: ALERTING_LOG_CODES.EVENTS_DATADOG_ALERT_SUBSCRIBER_FAILED,
          labels: { space_id: spaceId, connector_id: connectorId },
        });
      }
    },
  });
};

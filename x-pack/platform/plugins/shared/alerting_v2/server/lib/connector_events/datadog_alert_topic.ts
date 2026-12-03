/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  datadogAlert,
  getConnectorEventTopicName,
  type ConnectorEventBusData,
  type ConnectorEventTopicName,
} from '@kbn/connector-topics';
import { defineTopic, type Topic } from '@kbn/core/server';

/** Data the actions plugin publishes for an accepted Datadog alert. */
export type DatadogAlertBusData = ConnectorEventBusData<typeof datadogAlert.eventSchema>;

/** Datadog webhook body carried on {@link DatadogAlertBusData}. */
export type DatadogAlertBody = DatadogAlertBusData['body'];

type DatadogAlertTopic = Topic<
  DatadogAlertBusData,
  ConnectorEventTopicName<typeof datadogAlert.name>
>;

/** Event bus topic for accepted Datadog alerts (`connectors.datadog.alert`). */
export const datadogAlertTopic = defineTopic<DatadogAlertTopic>(
  getConnectorEventTopicName(datadogAlert.name)
);

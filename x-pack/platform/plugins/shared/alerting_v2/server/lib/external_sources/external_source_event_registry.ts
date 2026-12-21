/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExternalSourceType } from '@kbn/alerting-v2-schemas';
import {
  datadogAlert,
  getConnectorEventTopicName,
  type ConnectorEventHubFields,
  type ConnectorEventTopicName,
} from '@kbn/connector-topics';
import { defineTopic, type Topic } from '@kbn/core/server';
import { datadogEventMapper } from './event_mapping/datadog_event_mapper';
import type { ExternalSourceEventMapper } from './event_mapping/types';

export type ExternalSourceEventTopic = Topic<ConnectorEventHubFields>;

export interface ExternalSourceEventRegistration {
  /** Connector event topics that carry events of this source type. */
  readonly topics: readonly ExternalSourceEventTopic[];
  readonly mapper: ExternalSourceEventMapper;
}

/**
 * The bus topic token for a connector event id. Actions registers the topic with the same
 * name; the token here is built from the shared event name instead of importing the Actions
 * token, so alerting_v2 does not depend on the Actions runtime for it.
 */
const defineConnectorEventTopic = <TEventId extends string>(
  eventId: TEventId
): Topic<ConnectorEventHubFields, ConnectorEventTopicName<TEventId>> =>
  defineTopic<Topic<ConnectorEventHubFields, ConnectorEventTopicName<TEventId>>>(
    getConnectorEventTopicName(eventId)
  );

/**
 * How connector events become alert or signal events, per external source type. A new type in
 * `EXTERNAL_SOURCE_TYPES` fails to compile until it has an entry here.
 */
export const EXTERNAL_SOURCE_EVENT_REGISTRY: Readonly<
  Record<ExternalSourceType, ExternalSourceEventRegistration>
> = {
  datadog: {
    topics: [defineConnectorEventTopic(datadogAlert.name)],
    mapper: datadogEventMapper,
  },
};

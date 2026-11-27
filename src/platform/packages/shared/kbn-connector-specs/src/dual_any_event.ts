/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { anyEventSchema, slack2HitlAction } from '@kbn/connector-topics';
import { i18n } from '@kbn/i18n';
import { v4 as uuidv4 } from 'uuid';

import { connectorCatalogDisplayName } from './connector_display_name';
import type { ConnectorSpec } from './connector_spec';
import { toConnectorSpecEvent, type EventPayload } from './connector_spec_events';
import { buildEventId } from './event_type_id';
import { isDualConnectorSpec } from './is_dual_connector_spec';

/** Reserved `events.definitions` key. Spokes cannot declare or emit it. */
export const ANY_EVENT_KEY = 'any';

/**
 * Dual specs gain `{namespace}.any`.
 */
export const withDualAnyEvent = (spec: ConnectorSpec): ConnectorSpec => {
  if (!isDualConnectorSpec(spec) || spec.events === undefined) {
    return spec;
  }

  if (Object.hasOwn(spec.events.definitions, ANY_EVENT_KEY)) {
    throw new Error(
      `Connector spec ${spec.metadata.id} declares reserved event key "${ANY_EVENT_KEY}".`
    );
  }

  const displayName = connectorCatalogDisplayName(spec.metadata.displayName);
  const definition = toConnectorSpecEvent(
    {
      name: buildEventId(spec.metadata.id, ANY_EVENT_KEY),
      eventSchema: anyEventSchema,
    },
    {
      title: i18n.translate('connectorSpecs.events.any.title', {
        defaultMessage: 'Any event',
      }),
      description: i18n.translate('connectorSpecs.events.any.description', {
        defaultMessage:
          'Any event delivered to {displayName}. event.body is the vendor payload. Those fields are not guaranteed, and only events the vendor subscription actually delivers are received.',
        values: { displayName },
      }),
    }
  );

  return {
    ...spec,
    events: {
      ...spec.events,
      definitions: {
        ...spec.events.definitions,
        [ANY_EVENT_KEY]: definition,
      },
    },
  };
};

/**
 * For a dual type, append one platform `{namespace}.any` event.
 * Returns a copy of `events` when the spec is not dual, and when the list contains `slack2.hitl_action`.
 * Throws if `events` already contains that id.
 */
export const appendDualAnyEvent = ({
  spec,
  events,
  rawBody,
}: {
  spec: ConnectorSpec;
  events: readonly EventPayload[];
  rawBody: unknown;
}): EventPayload[] => {
  if (!isDualConnectorSpec(spec)) {
    return [...events];
  }

  const anyEventId = buildEventId(spec.metadata.id, ANY_EVENT_KEY);
  if (events.some((event) => event.eventId === anyEventId)) {
    throw new Error(`Connector ${spec.metadata.id} emitted reserved event id "${anyEventId}".`);
  }

  if (events.some((event) => event.eventId === slack2HitlAction.name)) {
    return [...events];
  }

  const firstCorrelationKey = events[0]?.correlationKey;
  const correlationKey =
    typeof firstCorrelationKey === 'string' && firstCorrelationKey.length > 0
      ? firstCorrelationKey
      : uuidv4();

  return [
    ...events,
    {
      eventId: anyEventId,
      correlationKey,
      payload: { body: rawBody },
    },
  ];
};

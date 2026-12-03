/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  connectorCatalogDisplayName,
  connectorEventSpecs,
  connectorSpecHasEvents,
  INBOUND_WEBHOOK_CONNECTOR_TYPE_ID,
} from '@kbn/connector-specs';
import type { ConnectorSpec } from '@kbn/connector-specs';
import { slack2HitlAction } from '@kbn/connector-topics';
import {
  getConnectorEventTriggerDefinitions,
  getConnectorTypeIdForTriggerEventId,
} from './connector_event_triggers';

const expectedConnectorEventTitles = (specs: readonly ConnectorSpec[]): Map<string, string> =>
  new Map(
    specs.filter(connectorSpecHasEvents).flatMap((spec) => {
      const events = spec.events;
      if (!events) {
        return [];
      }
      const displayName = connectorCatalogDisplayName(spec.metadata.displayName);
      return Object.values(events.definitions)
        .filter((eventDefinition) => eventDefinition.eventId !== slack2HitlAction.name)
        .map(
          (eventDefinition) =>
            [eventDefinition.eventId, `${displayName} - ${eventDefinition.title}`] as const
        );
    })
  );

describe('getConnectorTypeIdForTriggerEventId', () => {
  it('maps inboundWebhook.received to .inboundWebhook', () => {
    expect(getConnectorTypeIdForTriggerEventId('inboundWebhook.received')).toBe(
      INBOUND_WEBHOOK_CONNECTOR_TYPE_ID
    );
  });

  it('returns undefined for built-in or unregistered trigger ids', () => {
    expect(getConnectorTypeIdForTriggerEventId('cases.updated')).toBeUndefined();
    expect(getConnectorTypeIdForTriggerEventId('manual')).toBeUndefined();
  });

  it('maps each catalog event id to its connector type', () => {
    const specs = connectorEventSpecs.filter(connectorSpecHasEvents);

    expect(specs.length).toBeGreaterThan(0);
    for (const spec of specs) {
      for (const eventDefinition of Object.values(spec.events.definitions)) {
        expect(getConnectorTypeIdForTriggerEventId(eventDefinition.eventId)).toBe(spec.metadata.id);
      }
    }
  });
});

describe('getConnectorEventTriggerDefinitions', () => {
  it('returns no triggers when inbound events are disabled', () => {
    expect(getConnectorEventTriggerDefinitions({ inboundEventsEnabled: false })).toEqual([]);
  });

  it('prefixes each event title with the connector display name', () => {
    const definitions = getConnectorEventTriggerDefinitions({ inboundEventsEnabled: true });
    const expected = expectedConnectorEventTitles(connectorEventSpecs);

    expect(expected.size).toBeGreaterThan(0);
    expect(definitions.every((definition) => definition.requiresConnectorId)).toBe(true);
    expect(definitions.find((definition) => definition.id === 'slack2.message')?.title).toBe(
      'Slack - Message posted'
    );
    expect(new Map(definitions.map((definition) => [definition.id, definition.title]))).toEqual(
      expected
    );
  });

  it('keeps slack2.hitl_action off the workflow start catalog', () => {
    const ids = getConnectorEventTriggerDefinitions({ inboundEventsEnabled: true }).map(
      (definition) => definition.id
    );

    expect(slack2HitlAction.name).toBe('slack2.hitl_action');
    expect(ids).toContain('slack2.message');
    expect(ids).not.toContain(slack2HitlAction.name);
  });
});

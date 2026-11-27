/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { anyEventSchema, slack2HitlAction } from '@kbn/connector-topics';

import * as connectorsSpecs from './all_specs';
import { connectorEventSpecs } from './connector_event_specs';
import type { ConnectorSpec } from './connector_spec';
import type { EventPayload } from './connector_spec_events';
import { ANY_EVENT_KEY, appendDualAnyEvent, withDualAnyEvent } from './dual_any_event';
import { buildEventId } from './event_type_id';
import { isDualConnectorSpec } from './is_dual_connector_spec';
import { InboundWebhook } from './specs/inbound_webhook/inbound_webhook';
import { Unifi } from './specs/unifi/unifi';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const dualSpecs = Object.values(connectorsSpecs).filter(isDualConnectorSpec);

const requireSpec = (connectorTypeId: string): ConnectorSpec => {
  const spec = dualSpecs.find((candidate) => candidate.metadata.id === connectorTypeId);
  if (spec === undefined) {
    throw new Error(`Missing dual spec ${connectorTypeId}`);
  }
  return spec;
};

const namedEvent = (eventId: string, correlationKey: string): EventPayload => ({
  eventId,
  correlationKey,
  payload: { text: 'hi' },
});

describe('withDualAnyEvent', () => {
  it('returns inbound-only and outbound-only specs unchanged', () => {
    expect(withDualAnyEvent(InboundWebhook)).toBe(InboundWebhook);
    expect(InboundWebhook.events?.definitions).not.toHaveProperty(ANY_EVENT_KEY);
    expect(withDualAnyEvent(Unifi)).toBe(Unifi);
  });

  it('adds any event to each current dual spec without mutating the author spec', () => {
    const anyEventIds = dualSpecs.map((spec) => {
      const authorKeys = spec.events ? Object.keys(spec.events.definitions) : [];
      const wrapped = withDualAnyEvent(spec);
      const definition = wrapped.events?.definitions[ANY_EVENT_KEY];

      expect(wrapped).not.toBe(spec);
      expect(wrapped.events).not.toBe(spec.events);
      expect(spec.events ? Object.keys(spec.events.definitions) : []).toEqual(authorKeys);
      expect(definition?.eventId).toBe(buildEventId(spec.metadata.id, ANY_EVENT_KEY));
      expect(definition?.title).toBe('Any event');
      expect(definition?.eventSchema).toBe(anyEventSchema);
      expect(definition?.eventSchema.safeParse({ body: { delivered: true } }).success).toBe(true);
      expect(definition?.description).toContain('event.body is the vendor payload');
      expect(definition?.description).toContain(
        'only events the vendor subscription actually delivers are received'
      );

      return definition?.eventId;
    });

    expect(anyEventIds.sort()).toEqual([
      'datadog.any',
      'github.any',
      'microsoft-teams.any',
      'servicenow_search.any',
      'slack2.any',
    ]);
  });

  it('omits a trailing catalog version from the description', () => {
    const slack = requireSpec('.slack2');
    const definition = withDualAnyEvent(slack).events?.definitions[ANY_EVENT_KEY];

    expect(slack.metadata.displayName).toBe('Slack (v2)');
    expect(definition?.description).toContain('Any event delivered to Slack.');
    expect(definition?.description).not.toContain('Slack (v2)');
  });

  it('throws when the author spec already declares key any', () => {
    const slack = requireSpec('.slack2');
    if (slack.events === undefined) {
      throw new Error('Slack spec has no events');
    }
    const [authorEvent] = Object.values(slack.events.definitions);
    const reserved = {
      ...slack,
      events: {
        ...slack.events,
        definitions: {
          ...slack.events.definitions,
          [ANY_EVENT_KEY]: authorEvent,
        },
      },
    };

    expect(() => withDualAnyEvent(reserved)).toThrow(
      'Connector spec .slack2 declares reserved event key "any".'
    );
  });

  it('puts any event on the consumer catalog and leaves the author spec raw', () => {
    const slack = connectorEventSpecs.find((spec) => spec.metadata.id === '.slack2');

    expect(slack?.events?.definitions[ANY_EVENT_KEY]?.eventId).toBe('slack2.any');
    expect(requireSpec('.slack2').events?.definitions).not.toHaveProperty(ANY_EVENT_KEY);
    expect(connectorEventSpecs.find((spec) => spec.metadata.id === '.inboundWebhook')).toBe(
      InboundWebhook
    );
  });
});

describe('appendDualAnyEvent', () => {
  const slack = requireSpec('.slack2');
  const rawBody = { type: 'event_callback', event_id: 'Ev1' };

  it('appends one any event with the same correlation key and the raw body', () => {
    const events = [namedEvent('slack2.message', 'evt-1')];

    expect(appendDualAnyEvent({ spec: slack, events, rawBody })).toEqual([
      events[0],
      {
        eventId: 'slack2.any',
        correlationKey: 'evt-1',
        payload: { body: rawBody },
      },
    ]);
    expect(events).toHaveLength(1);
  });

  it('appends one any event for several named events, using the first correlation key', () => {
    const events = [
      namedEvent('slack2.message', 'first'),
      namedEvent('slack2.app_mention', 'second'),
    ];
    const appended = appendDualAnyEvent({ spec: slack, events, rawBody });

    expect(appended).toHaveLength(3);
    expect(appended[2]).toEqual({
      eventId: 'slack2.any',
      correlationKey: 'first',
      payload: { body: rawBody },
    });
  });

  it('mints a correlation key when the spoke list is empty', () => {
    const [appended] = appendDualAnyEvent({ spec: slack, events: [], rawBody });

    expect(appended?.eventId).toBe('slack2.any');
    expect(appended?.payload).toEqual({ body: rawBody });
    expect(appended?.correlationKey).toMatch(UUID);
  });

  it('mints a correlation key when the first spoke key is empty', () => {
    const appended = appendDualAnyEvent({
      spec: slack,
      events: [namedEvent('slack2.message', ''), namedEvent('slack2.app_mention', 'second')],
      rawBody: 1,
    });

    expect(appended[2]?.correlationKey).toMatch(UUID);
    expect(appended[2]?.correlationKey).not.toBe('second');
    expect(appended[2]?.payload).toEqual({ body: 1 });
  });

  it('throws when the spoke list already contains the reserved id', () => {
    expect(() =>
      appendDualAnyEvent({
        spec: slack,
        events: [namedEvent('slack2.any', 'evt-1')],
        rawBody,
      })
    ).toThrow('Connector .slack2 emitted reserved event id "slack2.any".');
  });

  it('returns a HITL list unchanged', () => {
    const events = [namedEvent(slack2HitlAction.name, 'hitl-1')];

    expect(appendDualAnyEvent({ spec: slack, events, rawBody })).toEqual(events);
  });

  it('returns inbound-only and outbound-only lists unchanged', () => {
    const received = [namedEvent('inboundWebhook.received', 'corr-1')];

    expect(appendDualAnyEvent({ spec: InboundWebhook, events: received, rawBody })).toEqual(
      received
    );
    expect(appendDualAnyEvent({ spec: Unifi, events: [], rawBody })).toEqual([]);
  });
});

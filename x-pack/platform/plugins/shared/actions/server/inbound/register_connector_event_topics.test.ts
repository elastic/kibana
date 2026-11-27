/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { connectorEventSpecs, connectorSpecHasEvents } from '@kbn/connector-specs';
import { getConnectorEventTopicName, slack2HitlAction } from '@kbn/connector-topics';

import { registerConnectorEventTopics } from './register_connector_event_topics';

const catalogEventIds = connectorEventSpecs
  .filter(connectorSpecHasEvents)
  .flatMap((spec) =>
    Object.values(spec.events.definitions).map((definition) => definition.eventId)
  );

describe('registerConnectorEventTopics', () => {
  it('registers a connectors-prefixed topic for each catalog event except slack2.hitl_action', () => {
    const registerTopic = jest.fn();
    const topics = registerConnectorEventTopics(registerTopic);
    const registeredNames = registerTopic.mock.calls.map(([topic]) => topic.name);
    const registeredEventIds = catalogEventIds.filter(
      (eventId) => eventId !== slack2HitlAction.name
    );

    expect(catalogEventIds).toContain(slack2HitlAction.name);
    expect(registeredNames).toEqual(registeredEventIds.map(getConnectorEventTopicName));
    expect(registeredNames).not.toContain(slack2HitlAction.name);
    expect(registeredNames).not.toContain(getConnectorEventTopicName(slack2HitlAction.name));
    expect([...topics.keys()]).toEqual(registeredEventIds);
    for (const [eventId, topic] of topics) {
      expect(topic.name).toBe(getConnectorEventTopicName(eventId));
    }
  });
});

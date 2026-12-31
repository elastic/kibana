/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EXTERNAL_SOURCE_TYPES } from '@kbn/alerting-v2-schemas';
import { connectorsSpecs } from '@kbn/connector-specs';
import { getConnectorEventTopicName } from '@kbn/connector-topics';
import { EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS } from '../../../common/external_sources/external_source_connector_type_ids';
import { EXTERNAL_SOURCE_EVENT_REGISTRY } from './external_source_event_registry';

const getSpecEventTopicNames = (connectorTypeId: string): string[] =>
  Object.values(connectorsSpecs)
    .filter((spec) => spec.metadata.id === connectorTypeId)
    .flatMap((spec) => Object.values(spec.events?.definitions ?? {}))
    .map(({ eventId }) => getConnectorEventTopicName(eventId));

describe('EXTERNAL_SOURCE_EVENT_REGISTRY', () => {
  it('has exactly one entry for every external source type', () => {
    expect(Object.keys(EXTERNAL_SOURCE_EVENT_REGISTRY).sort()).toEqual(
      [...EXTERNAL_SOURCE_TYPES].sort()
    );
  });

  it.each(EXTERNAL_SOURCE_TYPES)('maps %s with a mapper of the same type', (type) => {
    expect(EXTERNAL_SOURCE_EVENT_REGISTRY[type].mapper.type).toBe(type);
  });

  it.each(EXTERNAL_SOURCE_TYPES)('subscribes %s to at least one topic', (type) => {
    expect(EXTERNAL_SOURCE_EVENT_REGISTRY[type].topics.length).toBeGreaterThan(0);
  });

  it.each(EXTERNAL_SOURCE_TYPES)(
    'subscribes %s only to events its connector spec declares',
    (type) => {
      const specTopicNames = getSpecEventTopicNames(EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS[type]);

      expect(specTopicNames.length).toBeGreaterThan(0);
      for (const { name } of EXTERNAL_SOURCE_EVENT_REGISTRY[type].topics) {
        expect(specTopicNames).toContain(name);
      }
    }
  );

  it('uses the topic name Actions publishes for the Datadog alert event', () => {
    expect(EXTERNAL_SOURCE_EVENT_REGISTRY.datadog.topics.map(({ name }) => name)).toEqual([
      'connectors.datadog.alert',
    ]);
  });

  it('does not share a topic between two source types', () => {
    const topicNames = EXTERNAL_SOURCE_TYPES.flatMap((type) =>
      EXTERNAL_SOURCE_EVENT_REGISTRY[type].topics.map(({ name }) => name)
    );

    expect(new Set(topicNames).size).toBe(topicNames.length);
  });
});

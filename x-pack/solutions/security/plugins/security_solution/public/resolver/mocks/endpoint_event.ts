/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SafeResolverEvent } from '@kbn/security-solution-endpoint-common';

/**
 * Simple mock endpoint event that works for tree layouts.
 */
export function mockEndpointEvent({
  entityID,
  processName = 'process name',
  parentEntityID,
  timestamp = 0,
  eventType = 'start',
  eventCategory = 'process',
  pid = 0,
  eventID = 'event id',
}: {
  entityID: string;
  processName?: string;
  parentEntityID?: string;
  timestamp?: number;
  eventType?: string;
  eventCategory?: string;
  pid?: number;
  eventID?: string | number;
}): SafeResolverEvent {
  return {
    '@timestamp': timestamp,
    event: {
      type: eventType,
      category: eventCategory,
      id: String(eventID),
    },
    agent: {
      id: 'agent.id',
      version: 'agent.version',
      type: 'agent.type',
    },
    ecs: {
      version: 'ecs.version',
    },
    user: {
      name: 'user.name',
      domain: 'user.domain',
    },
    process: {
      entity_id: entityID,
      executable: 'executable',
      args: ['args0', 'args1', 'args2'],
      name: processName,
      pid,
      hash: {
        md5: 'hash.md5',
      },
      parent: {
        pid: 0,
        entity_id: parentEntityID,
      },
    },
  };
}

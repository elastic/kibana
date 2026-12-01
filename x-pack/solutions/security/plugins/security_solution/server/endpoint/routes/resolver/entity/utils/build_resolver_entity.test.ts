/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { resolverEntity } from './build_resolver_entity';

describe('resolverEntity', () => {
  it('returns the endpoint schema for a hit whose _source has flat dotted keys', () => {
    const hit = {
      _index: '.ds-logs-endpoint.events.process-default-2026.12.01-000003',
      _id: 'doc-1',
      _source: {
        'agent.type': 'endpoint',
        'process.entity_id': 'node-1',
        'agent.id': 'agent-1',
      },
    } as estypes.SearchHit<unknown>;

    expect(resolverEntity([hit])).toEqual([
      {
        name: 'endpoint',
        schema: {
          id: 'process.entity_id',
          parent: 'process.parent.entity_id',
          ancestry: 'process.Ext.ancestry',
          name: 'process.name',
          agentId: 'agent.id',
        },
        id: 'node-1',
        agentId: 'agent-1',
      },
    ]);
  });
});

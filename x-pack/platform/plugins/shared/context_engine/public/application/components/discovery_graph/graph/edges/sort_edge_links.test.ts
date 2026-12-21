/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiscoveryEdgeLink } from '../../types';

import { sortEdgeLinks } from './sort_edge_links';

const link = ({
  label,
  typeLabel,
  groupId,
}: {
  label: string;
  typeLabel: string;
  groupId: 'fact' | 'entity';
}): DiscoveryEdgeLink => ({
  label,
  typeLabel,
  groupId,
  relation: 'relates_to',
  destination: { focusId: 'focus', kiNodeId: `ki:${label}` },
});

describe('sortEdgeLinks', () => {
  it('sorts by group before label title', () => {
    const entityA = link({ label: 'A', typeLabel: 'User', groupId: 'entity' });
    const factZ = link({ label: 'Z', typeLabel: 'Query', groupId: 'fact' });

    expect(sortEdgeLinks([entityA, factZ])).toEqual([factZ, entityA]);
  });

  it('sorts by typeLabel within the same group', () => {
    const policy = link({ label: 'Title', typeLabel: 'Policy', groupId: 'fact' });
    const query = link({ label: 'Title', typeLabel: 'Query', groupId: 'fact' });

    expect(sortEdgeLinks([query, policy])).toEqual([policy, query]);
  });

  it('sorts by label within the same group and type', () => {
    const b = link({ label: 'B', typeLabel: 'Query', groupId: 'fact' });
    const a = link({ label: 'A', typeLabel: 'Query', groupId: 'fact' });

    expect(sortEdgeLinks([b, a])).toEqual([a, b]);
  });

  it('does not mutate the input array', () => {
    const input = [
      link({ label: 'B', typeLabel: 'Query', groupId: 'fact' }),
      link({ label: 'A', typeLabel: 'Query', groupId: 'fact' }),
    ];
    const snapshot = [...input];

    sortEdgeLinks(input);

    expect(input).toEqual(snapshot);
  });
});

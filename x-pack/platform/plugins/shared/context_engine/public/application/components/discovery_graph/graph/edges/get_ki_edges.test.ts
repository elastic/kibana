/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../../common/dreaming';
import type {
  KiConnection,
  KiConnectionEnd,
} from '../../../../../../common/http_api/knowledge_indicators';
import { getNodeId } from '../../helpers';
import { packKiLayout, packTypeLayout } from '../layout/pack_layout';
import { getKiEdges } from './get_ki_edges';

const layout = packTypeLayout([
  { type: `${FACT_TYPE_PREFIX}query`, count: 4 },
  { type: `${FACT_TYPE_PREFIX}policy`, count: 2 },
  { type: `${ENTITY_TYPE_PREFIX}user`, count: 3 },
  { type: `${ENTITY_TYPE_PREFIX}host`, count: 2 },
]);

const factGroupId = getNodeId('group', 'fact');
const entityGroupId = getNodeId('group', 'entity');
const factTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}query`);
const factPolicyTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}policy`);
const entityTypeId = getNodeId('type', `${ENTITY_TYPE_PREFIX}user`);

const factGroup = layout.byId.get(factGroupId);
const entityGroup = layout.byId.get(entityGroupId);
const factType = layout.byId.get(factTypeId);
const entityType = layout.byId.get(entityTypeId);

if (
  factGroup === undefined ||
  entityGroup === undefined ||
  factType === undefined ||
  entityType === undefined ||
  factType.level !== 'type' ||
  entityType.level !== 'type'
) {
  throw new Error('fixture layout incomplete');
}

const kiConnection = ({
  relationshipId = 'rel',
  ...ki
}: Partial<KiConnectionEnd> & { id: string; relationshipId?: string }): KiConnection => ({
  relationship: { id: relationshipId },
  relation: 'relates_to',
  direction: 'outgoing',
  ki: { type: `${FACT_TYPE_PREFIX}query`, ...ki },
});

describe('getKiEdges', () => {
  const factKis = packKiLayout(factType, [
    { id: 'source', index: 'idx', status: 'active' },
    { id: 'drawn-target', index: 'idx', status: 'active' },
    { id: 'self', index: 'idx', status: 'active' },
  ]);
  const sourceKi = factKis.find(({ ki }) => ki.id === 'source');
  const drawnTargetKi = factKis.find(({ ki }) => ki.id === 'drawn-target');

  if (sourceKi === undefined || drawnTargetKi === undefined) {
    throw new Error('fixture KIs incomplete');
  }

  drawnTargetKi.label = 'Drawn title';

  const baseParams = {
    source: sourceKi,
    kiNodes: factKis,
    layout,
    focus: factTypeId,
  };

  it('links a drawn connected KI and prefers ki.title', () => {
    const targetId = drawnTargetKi.id;
    const edges = getKiEdges({
      ...baseParams,
      connections: [kiConnection({ id: 'drawn-target', title: 'Conn title' })],
    });

    expect(edges).toHaveLength(1);
    expect(edges[0]?.targetId).toBe(targetId);
    expect(edges[0]?.targetGroupId).toBe('fact');
    expect(edges[0]?.label).toBe('Conn title');
    expect(edges[0]?.relation).toBe('relates_to');
    expect(edges[0]?.destination).toEqual({ focusId: factTypeId, kiNodeId: targetId });
    expect(edges[0]?.count).toBe(1);
  });

  it('falls back to the drawn KI label when ki.title is empty', () => {
    const label = getKiEdges({
      ...baseParams,
      connections: [kiConnection({ id: 'drawn-target' })],
    })[0]?.label;

    expect(label).toBe('Drawn title');
  });

  it('falls back to the ki id when no labels are available', () => {
    const edges = getKiEdges({
      ...baseParams,
      connections: [kiConnection({ id: 'sibling-type', type: `${FACT_TYPE_PREFIX}policy` })],
    });

    expect(edges[0]?.label).toBe('sibling-type');
  });

  it('targets a sibling type node when the connected KI is not drawn', () => {
    const edges = getKiEdges({
      ...baseParams,
      connections: [kiConnection({ id: 'sibling-type', type: `${FACT_TYPE_PREFIX}policy` })],
    });

    expect(edges).toHaveLength(1);
    expect(edges[0]?.targetId).toBe(factPolicyTypeId);
    expect(edges[0]?.targetGroupId).toBe('fact');
    expect(edges[0]?.destination.kiNodeId).toBe(getNodeId('ki', 'sibling-type'));
  });

  it('targets the other group circle when the connected KI is in that group', () => {
    const edges = getKiEdges({
      ...baseParams,
      connections: [kiConnection({ id: 'other-group', type: `${ENTITY_TYPE_PREFIX}user` })],
    });

    expect(edges[0]?.targetId).toBe(entityGroupId);
    expect(edges[0]?.targetGroupId).toBe('entity');
    expect(edges[0]?.destination.focusId).toBe(entityTypeId);
  });

  it('merges undrawn KIs of the same type into one edge that focuses the type', () => {
    const edges = getKiEdges({
      ...baseParams,
      connections: [
        kiConnection({ id: 'policy-1', type: `${FACT_TYPE_PREFIX}policy` }),
        kiConnection({ id: 'policy-2', type: `${FACT_TYPE_PREFIX}policy` }),
      ],
    });

    expect(edges).toHaveLength(1);
    expect(edges[0]?.id).toBe(`${sourceKi.id}->${factPolicyTypeId}`);
    expect(edges[0]?.targetId).toBe(factPolicyTypeId);
    expect(edges[0]?.count).toBe(2);
    expect(edges[0]?.destination).toEqual({ focusId: factPolicyTypeId });
  });

  it('merges undrawn KIs in another group into one edge that focuses the group', () => {
    const edges = getKiEdges({
      ...baseParams,
      connections: [
        kiConnection({ id: 'user-1', type: `${ENTITY_TYPE_PREFIX}user` }),
        kiConnection({ id: 'user-2', type: `${ENTITY_TYPE_PREFIX}user` }),
      ],
    });

    expect(edges).toHaveLength(1);
    expect(edges[0]?.targetId).toBe(entityGroupId);
    expect(edges[0]?.count).toBe(2);
    expect(edges[0]?.destination).toEqual({ focusId: entityGroupId });
  });

  it('merges undrawn KIs of different types in the same other group into one edge', () => {
    const edges = getKiEdges({
      ...baseParams,
      connections: [
        kiConnection({ id: 'user-undrawn', type: `${ENTITY_TYPE_PREFIX}user` }),
        kiConnection({ id: 'host-undrawn', type: `${ENTITY_TYPE_PREFIX}host` }),
      ],
    });

    expect(edges).toHaveLength(1);
    expect(edges[0]?.targetId).toBe(entityGroupId);
    expect(edges[0]?.count).toBe(2);
    expect(edges[0]?.destination).toEqual({ focusId: entityGroupId });
  });

  it('keeps a drawn KI as its own edge next to a merged one', () => {
    const edges = getKiEdges({
      ...baseParams,
      connections: [
        kiConnection({ id: 'drawn-target', title: 'Drawn' }),
        kiConnection({ id: 'policy-1', type: `${FACT_TYPE_PREFIX}policy` }),
        kiConnection({ id: 'policy-2', type: `${FACT_TYPE_PREFIX}policy` }),
      ],
    });

    expect(edges).toHaveLength(2);
    const drawnEdge = edges.find((edge) => edge.targetId === drawnTargetKi.id);
    const mergedEdge = edges.find((edge) => edge.targetId === factPolicyTypeId);

    expect(drawnEdge?.count).toBe(1);
    expect(drawnEdge?.destination.kiNodeId).toBe(drawnTargetKi.id);
    expect(mergedEdge?.count).toBe(2);
    expect(mergedEdge?.destination).toEqual({ focusId: factPolicyTypeId });
  });

  it('skips a KI of the focused type that is not drawn', () => {
    const entityKis = packKiLayout(entityType, [
      { id: 'entity-ki', index: 'idx', status: 'active' },
    ]);
    const entitySource = entityKis[0];
    if (entitySource === undefined) {
      throw new Error('entity KI missing');
    }

    expect(
      getKiEdges({
        source: entitySource,
        kiNodes: [...factKis, ...entityKis],
        layout,
        focus: entityTypeId,
        connections: [kiConnection({ id: 'in-focused-type', type: `${ENTITY_TYPE_PREFIX}user` })],
      })
    ).toEqual([]);
  });

  it('skips soft-deleted KIs and does not count them on a merged type edge', () => {
    expect(
      getKiEdges({
        ...baseParams,
        connections: [
          kiConnection({
            id: 'policy-deleted',
            type: `${FACT_TYPE_PREFIX}policy`,
            status: 'deleted',
          }),
        ],
      })
    ).toEqual([]);

    const edges = getKiEdges({
      ...baseParams,
      connections: [
        kiConnection({ id: 'policy-1', type: `${FACT_TYPE_PREFIX}policy` }),
        kiConnection({
          id: 'policy-deleted',
          type: `${FACT_TYPE_PREFIX}policy`,
          status: 'deleted',
        }),
      ],
    });

    expect(edges).toHaveLength(1);
    expect(edges[0]?.count).toBe(1);
  });

  it('skips missing type, unknown types, self connections, and duplicate targets', () => {
    const connections = [
      kiConnection({ id: 'source' }),
      kiConnection({ id: 'missing-type', type: undefined }),
      kiConnection({ id: 'unknown', type: 'fact.unknown' }),
      kiConnection({ id: 'drawn-target', title: 'first' }),
      kiConnection({ id: 'drawn-target', title: 'duplicate', relationshipId: 'rel-2' }),
    ];

    const edges = getKiEdges({ ...baseParams, connections });

    expect(edges).toHaveLength(1);
    expect(edges[0]?.label).toBe('first');
    expect(edges[0]?.id).toBe(`${sourceKi.id}->${drawnTargetKi.id}`);
  });
});

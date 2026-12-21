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
import { getKiKey, getNodeId } from '../../helpers';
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
const entityHostTypeId = getNodeId('type', `${ENTITY_TYPE_PREFIX}host`);

const factGroup = layout.byId.get(factGroupId);
const entityGroup = layout.byId.get(entityGroupId);
const factType = layout.byId.get(factTypeId);
const entityType = layout.byId.get(entityTypeId);
const factPolicyType = layout.byId.get(factPolicyTypeId);
const entityHostType = layout.byId.get(entityHostTypeId);

if (
  factGroup === undefined ||
  entityGroup === undefined ||
  factType === undefined ||
  entityType === undefined ||
  factPolicyType === undefined ||
  entityHostType === undefined ||
  factType.level !== 'type' ||
  entityType.level !== 'type' ||
  factPolicyType.level !== 'type' ||
  entityHostType.level !== 'type'
) {
  throw new Error('fixture layout incomplete');
}

const kiConnection = ({
  relationshipId = 'rel',
  ...ki
}: Partial<KiConnectionEnd> & { id: string; relationshipId?: string }): KiConnection => ({
  relationship: { id: relationshipId, index: 'rel-idx' },
  relation: 'relates_to',
  direction: 'outgoing',
  ki: { index: 'idx', type: `${FACT_TYPE_PREFIX}query`, ...ki },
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
    expect(edges[0]?.links).toHaveLength(1);
    expect(edges[0]?.links[0]).toEqual({
      label: 'Conn title',
      relation: 'relates_to',
      typeLabel: factType.label,
      groupId: 'fact',
      destination: { focusId: factTypeId, kiNodeId: targetId },
    });
  });

  it('falls back to the drawn KI label when ki.title is empty', () => {
    const linkLabel = getKiEdges({
      ...baseParams,
      connections: [kiConnection({ id: 'drawn-target' })],
    })[0]?.links[0]?.label;

    expect(linkLabel).toBe('Drawn title');
  });

  it('falls back to the ki id when no labels are available', () => {
    const edges = getKiEdges({
      ...baseParams,
      connections: [kiConnection({ id: 'sibling-type', type: `${FACT_TYPE_PREFIX}policy` })],
    });

    expect(edges[0]?.links[0]?.label).toBe('sibling-type');
  });

  it('targets a sibling type node when the connected KI is not drawn', () => {
    const edges = getKiEdges({
      ...baseParams,
      connections: [kiConnection({ id: 'sibling-type', type: `${FACT_TYPE_PREFIX}policy` })],
    });

    expect(edges).toHaveLength(1);
    expect(edges[0]?.targetId).toBe(factPolicyTypeId);
    expect(edges[0]?.targetGroupId).toBe('fact');
    expect(edges[0]?.links[0]?.destination.kiNodeId).toBe(
      getNodeId('ki', getKiKey({ index: 'idx', id: 'sibling-type' }))
    );
    expect(edges[0]?.links[0]?.typeLabel).toBe(factPolicyType.label);
    expect(edges[0]?.links[0]?.groupId).toBe('fact');
    expect(edges[0]?.links[0]?.destination.focusId).toBe(factPolicyTypeId);
  });

  it('targets the other group circle when the connected KI is in that group', () => {
    const edges = getKiEdges({
      ...baseParams,
      connections: [kiConnection({ id: 'other-group', type: `${ENTITY_TYPE_PREFIX}user` })],
    });

    expect(edges[0]?.targetId).toBe(entityGroupId);
    expect(edges[0]?.targetGroupId).toBe('entity');
    expect(edges[0]?.links[0]?.destination.focusId).toBe(entityTypeId);
    expect(edges[0]?.links[0]?.typeLabel).toBe(entityType.label);
    expect(edges[0]?.links[0]?.groupId).toBe('entity');
  });

  it('accumulates undrawn KIs of the same type into one edge with ordered links', () => {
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
    expect(edges[0]?.links).toHaveLength(2);
    expect(edges[0]?.links[0]?.label).toBe('policy-1');
    expect(edges[0]?.links[1]?.label).toBe('policy-2');
    expect(edges[0]?.links[0]?.destination).toEqual({
      focusId: factPolicyTypeId,
      kiNodeId: getNodeId('ki', getKiKey({ index: 'idx', id: 'policy-1' })),
    });
    expect(edges[0]?.links[1]?.destination).toEqual({
      focusId: factPolicyTypeId,
      kiNodeId: getNodeId('ki', getKiKey({ index: 'idx', id: 'policy-2' })),
    });
  });

  it('accumulates undrawn KIs in another group into one edge with per-link destinations', () => {
    const edges = getKiEdges({
      ...baseParams,
      connections: [
        kiConnection({ id: 'user-1', type: `${ENTITY_TYPE_PREFIX}user` }),
        kiConnection({ id: 'user-2', type: `${ENTITY_TYPE_PREFIX}user` }),
      ],
    });

    expect(edges).toHaveLength(1);
    expect(edges[0]?.targetId).toBe(entityGroupId);
    expect(edges[0]?.links).toHaveLength(2);
    expect(edges[0]?.links[0]?.destination.focusId).toBe(entityTypeId);
    expect(edges[0]?.links[1]?.destination.focusId).toBe(entityTypeId);
  });

  it('holds links to different types when undrawn KIs share a group target', () => {
    const edges = getKiEdges({
      ...baseParams,
      connections: [
        kiConnection({ id: 'user-undrawn', type: `${ENTITY_TYPE_PREFIX}user` }),
        kiConnection({ id: 'host-undrawn', type: `${ENTITY_TYPE_PREFIX}host` }),
      ],
    });

    expect(edges).toHaveLength(1);
    expect(edges[0]?.targetId).toBe(entityGroupId);
    expect(edges[0]?.links).toHaveLength(2);
    expect(edges[0]?.links[0]?.typeLabel).toBe(entityType.label);
    expect(edges[0]?.links[0]?.destination.focusId).toBe(entityTypeId);
    expect(edges[0]?.links[1]?.typeLabel).toBe(entityHostType.label);
    expect(edges[0]?.links[1]?.destination.focusId).toBe(entityHostTypeId);
  });

  it('keeps a drawn KI as a one-link edge next to a merged one', () => {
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

    expect(drawnEdge?.links).toHaveLength(1);
    expect(drawnEdge?.links[0]?.destination.kiNodeId).toBe(drawnTargetKi.id);
    expect(mergedEdge?.links).toHaveLength(2);
    expect(mergedEdge?.links[0]?.destination.focusId).toBe(factPolicyTypeId);
    expect(mergedEdge?.links[1]?.destination.focusId).toBe(factPolicyTypeId);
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

  it('skips missing index or type, unknown types, self connections, and duplicate targets', () => {
    const connections = [
      kiConnection({ id: 'source', index: 'idx' }),
      kiConnection({ id: 'missing-index', index: undefined }),
      kiConnection({ id: 'missing-type', type: undefined }),
      kiConnection({ id: 'unknown', type: 'fact.unknown' }),
      kiConnection({ id: 'drawn-target', title: 'first' }),
      kiConnection({ id: 'drawn-target', title: 'duplicate', relationshipId: 'rel-2' }),
    ];

    const edges = getKiEdges({ ...baseParams, connections });

    expect(edges).toHaveLength(1);
    expect(edges[0]?.links[0]?.label).toBe('first');
    expect(edges[0]?.id).toBe(`${sourceKi.id}->${drawnTargetKi.id}`);
  });
});

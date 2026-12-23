/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../../common/dreaming';
import { getNodeId } from '../../helpers';
import { packTypeLayout } from '../layout/pack_layout';
import { getFocusPath, isShownAtFocus, isZoomingOut } from './focus';

const layout = packTypeLayout([
  { type: `${FACT_TYPE_PREFIX}query`, count: 6 },
  { type: `${FACT_TYPE_PREFIX}policy`, count: 2 },
  { type: `${ENTITY_TYPE_PREFIX}user`, count: 4 },
]);

const factGroupId = getNodeId('group', 'fact');
const entityGroupId = getNodeId('group', 'entity');
const factQueryTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}query`);
const factPolicyTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}policy`);
const entityUserTypeId = getNodeId('type', `${ENTITY_TYPE_PREFIX}user`);

describe('getFocusPath', () => {
  it('returns an empty path for the whole graph', () => {
    expect(getFocusPath(layout, undefined)).toEqual([]);
  });

  it('returns an empty path for an unknown node id', () => {
    expect(getFocusPath(layout, getNodeId('type', 'missing'))).toEqual([]);
  });

  it('returns ancestors outermost first for a type focus', () => {
    const path = getFocusPath(layout, factQueryTypeId);
    expect(path.map(({ id }) => id)).toEqual([factGroupId, factQueryTypeId]);
  });
});

describe('isShownAtFocus', () => {
  it('shows top-level nodes even when the path is empty', () => {
    const factGroup = layout.byId.get(factGroupId);
    if (factGroup === undefined) {
      throw new Error('fixture layout incomplete');
    }
    expect(isShownAtFocus(factGroup, new Set())).toBe(true);
  });

  it('shows a node whose parent is on the path', () => {
    const factQueryType = layout.byId.get(factQueryTypeId);
    if (factQueryType === undefined) {
      throw new Error('fixture layout incomplete');
    }
    expect(isShownAtFocus(factQueryType, new Set([factGroupId]))).toBe(true);
  });

  it('hides a node whose parent is not on the path', () => {
    const factQueryType = layout.byId.get(factQueryTypeId);
    if (factQueryType === undefined) {
      throw new Error('fixture layout incomplete');
    }
    expect(isShownAtFocus(factQueryType, new Set())).toBe(false);
  });
});

describe('isZoomingOut', () => {
  it('is false when leaving the root', () => {
    expect(isZoomingOut(layout, undefined, factGroupId)).toBe(false);
  });

  it('is true when zooming out to the whole graph', () => {
    expect(isZoomingOut(layout, factQueryTypeId, undefined)).toBe(true);
  });

  it('is true when zooming out to an ancestor on the path', () => {
    expect(isZoomingOut(layout, factQueryTypeId, factGroupId)).toBe(true);
  });

  it('is false when zooming in to a descendant', () => {
    expect(isZoomingOut(layout, factGroupId, factQueryTypeId)).toBe(false);
  });

  it('is false when moving to a sibling', () => {
    expect(isZoomingOut(layout, factQueryTypeId, factPolicyTypeId)).toBe(false);
    expect(isZoomingOut(layout, factGroupId, entityGroupId)).toBe(false);
    expect(isZoomingOut(layout, factQueryTypeId, entityUserTypeId)).toBe(false);
  });
});

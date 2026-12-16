/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../../common/dreaming';
import type { KiListItem } from '../../../../../../common/http_api/knowledge_indicators';
import { getKiKey, getNodeId } from '../../helpers';
import type { KiNode, RenderedNode } from '../../types';
import { packKiLayout, packTypeLayout } from '../layout/pack_layout';
import { getRenderedNodes } from './get_rendered_nodes';

const layout = packTypeLayout([
  { type: `${FACT_TYPE_PREFIX}query`, count: 6 },
  { type: `${FACT_TYPE_PREFIX}policy`, count: 2 },
  { type: `${ENTITY_TYPE_PREFIX}user`, count: 4 },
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

const findRendered = (rendered: RenderedNode[], id: string): RenderedNode | undefined =>
  rendered.find(({ node }) => node.id === id);

const activeKi = (id: string): KiListItem => ({ id, index: 'idx', status: 'active' });

describe('getRenderedNodes', () => {
  it('with no focus renders only top-level group nodes', () => {
    const rendered = getRenderedNodes({ layout, kiNodes: [], focus: undefined });

    expect(rendered.map(({ node }) => node.id).sort()).toEqual([factGroupId, entityGroupId].sort());
    expect(rendered.every(({ node }) => node.level === 'group')).toBe(true);
    expect(rendered.every(({ isSelected }) => isSelected === false)).toBe(true);
    expect(rendered.every(({ isContainer }) => isContainer === false)).toBe(true);
    expect(rendered.every(({ isDimmed }) => isDimmed === false)).toBe(true);
    expect(rendered.every(({ isLabelVisible }) => isLabelVisible === true)).toBe(true);
  });

  it('with group focus renders groups and that group’s types only', () => {
    const rendered = getRenderedNodes({ layout, kiNodes: [], focus: factGroupId });

    const ids = rendered.map(({ node }) => node.id).sort();
    expect(ids).toEqual([factGroupId, entityGroupId, factTypeId, factPolicyTypeId].sort());
    expect(ids).not.toContain(entityTypeId);

    const focusedGroup = findRendered(rendered, factGroupId);
    const otherGroup = findRendered(rendered, entityGroupId);
    const inGroupType = findRendered(rendered, factTypeId);

    expect(focusedGroup?.isContainer).toBe(true);
    expect(focusedGroup?.isSelected).toBe(true);
    expect(otherGroup?.isContainer).toBe(false);
    expect(otherGroup?.isSelected).toBe(false);
    expect(inGroupType?.isContainer).toBe(false);
    expect(inGroupType?.isSelected).toBe(false);
    expect(focusedGroup?.isDimmed).toBe(false);
    expect(focusedGroup?.isLabelVisible).toBe(false);
    expect(otherGroup?.isDimmed).toBe(true);
    expect(otherGroup?.isLabelVisible).toBe(false);
    expect(inGroupType?.isDimmed).toBe(false);
    expect(inGroupType?.isLabelVisible).toBe(true);
  });

  it('with type focus adds KIs whose parent is on the path and flags containers', () => {
    const factKis = packKiLayout(factType, [activeKi('a'), activeKi('b')]);
    const entityKis = packKiLayout(entityType, [activeKi('c')]);
    const kiNodes: KiNode[] = [...factKis, ...entityKis];

    const rendered = getRenderedNodes({ layout, kiNodes, focus: factTypeId });

    const kiIds = rendered.filter(({ node }) => node.level === 'ki').map(({ node }) => node.id);
    expect(kiIds).toEqual(factKis.map(({ id }) => id));
    expect(kiIds).not.toContain(entityKis[0]?.id);

    const focusedType = findRendered(rendered, factTypeId);
    const ancestorGroup = findRendered(rendered, factGroupId);
    const siblingGroup = findRendered(rendered, entityGroupId);
    const firstKi = factKis[0] === undefined ? undefined : findRendered(rendered, factKis[0].id);

    expect(focusedType?.isContainer).toBe(true);
    expect(focusedType?.isSelected).toBe(true);
    expect(ancestorGroup?.isContainer).toBe(true);
    expect(ancestorGroup?.isSelected).toBe(false);
    expect(siblingGroup?.isContainer).toBe(false);
    expect(firstKi?.isContainer).toBe(false);
    expect(firstKi?.isSelected).toBe(false);
    expect(focusedType?.isDimmed).toBe(false);
    expect(focusedType?.isLabelVisible).toBe(true);
    expect(ancestorGroup?.isDimmed).toBe(false);
    expect(ancestorGroup?.isLabelVisible).toBe(false);
    expect(siblingGroup?.isDimmed).toBe(true);
    expect(siblingGroup?.isLabelVisible).toBe(false);
    expect(firstKi?.isDimmed).toBe(false);
    expect(firstKi?.isLabelVisible).toBe(true);

    const siblingFactType = findRendered(rendered, factPolicyTypeId);
    expect(siblingFactType?.isDimmed).toBe(true);
    expect(siblingFactType?.isLabelVisible).toBe(false);
  });

  it('excludes KIs whose type is not on the focus path', () => {
    const entityKis = packKiLayout(entityType, [activeKi('off-path')]);

    const rendered = getRenderedNodes({
      layout,
      kiNodes: entityKis,
      focus: factTypeId,
    });

    expect(rendered.some(({ node }) => node.level === 'ki')).toBe(false);
  });

  describe('selectedKiKey', () => {
    const selectedKi = activeKi('selected');
    const otherKi = activeKi('other');
    const factKis = packKiLayout(factType, [selectedKi, otherKi]);
    const [selectedKiNode, otherKiNode] = factKis;
    if (selectedKiNode === undefined || otherKiNode === undefined) {
      throw new Error('fixture KI layout incomplete');
    }

    it('selects and labels only the KI node with that key', () => {
      const rendered = getRenderedNodes({
        layout,
        kiNodes: factKis,
        focus: factTypeId,
        selectedKiKey: getKiKey(selectedKi),
      });

      const selected = findRendered(rendered, selectedKiNode.id);
      const other = findRendered(rendered, otherKiNode.id);
      expect(selected?.isSelected).toBe(true);
      expect(selected?.isLabelVisible).toBe(true);
      expect(selected?.isContainer).toBe(false);
      expect(other?.isSelected).toBe(false);
      expect(findRendered(rendered, factTypeId)?.isSelected).toBe(true);
    });

    it('ignores a key that matches no rendered KI', () => {
      const rendered = getRenderedNodes({
        layout,
        kiNodes: factKis,
        focus: factTypeId,
        selectedKiKey: getKiKey({ id: 'missing', index: 'idx' }),
      });

      expect(rendered.filter(({ node }) => node.level === 'ki').every((r) => !r.isSelected)).toBe(
        true
      );
    });

    it('never selects a group or type by key', () => {
      const rendered = getRenderedNodes({
        layout,
        kiNodes: [],
        focus: factGroupId,
        selectedKiKey: factType.key,
      });

      expect(findRendered(rendered, factTypeId)?.isSelected).toBe(false);
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiConnection } from '../../../../../../common/http_api/knowledge_indicators';
import { getKiRelationLabel, splitKiConnections } from './ki_connections_helpers';

const connection = (
  relation: string,
  direction: KiConnection['direction'],
  id: string,
  type?: string
): KiConnection => ({
  relationship: { id: `rel-${id}`, index: 'backing-1' },
  relation,
  direction,
  ki: { id, index: 'backing-1', status: 'active', ...(type !== undefined ? { type } : {}) },
});

describe('getKiRelationLabel', () => {
  it('capitalizes the first letter and replaces underscores with spaces', () => {
    expect(getKiRelationLabel('supplies')).toBe('Supplies');
    expect(getKiRelationLabel('sells_in')).toBe('Sells in');
    expect(getKiRelationLabel('is__member_of')).toBe('Is member of');
  });

  it('returns an empty relation as it is', () => {
    expect(getKiRelationLabel('')).toBe('');
  });
});

describe('splitKiConnections', () => {
  it('puts incoming about relationships under mentions and the rest under connected', () => {
    const { connected, mentions } = splitKiConnections([
      connection('about', 'incoming', 'fact-1', 'fact.pricing'),
      connection('about', 'outgoing', 'entity-1', 'entity.supplier'),
      connection('supplies', 'outgoing', 'cat-1', 'entity.product_category'),
    ]);

    expect(mentions.map((group) => group.connections.map(({ ki }) => ki.id))).toEqual([['fact-1']]);
    expect(connected.map((group) => group.connections.map(({ ki }) => ki.id))).toEqual([
      ['entity-1'],
      ['cat-1'],
    ]);
  });

  it('groups connected by relation, direction and the other end type, in that order', () => {
    const { connected } = splitKiConnections([
      connection('supplies', 'incoming', 'b', 'entity.supplier'),
      connection('sells_in', 'outgoing', 'r1', 'entity.region'),
      connection('supplies', 'outgoing', 'c2', 'entity.product_category'),
      connection('supplies', 'outgoing', 'a', 'entity.brand'),
      connection('supplies', 'outgoing', 'c1', 'entity.product_category'),
    ]);

    expect(
      connected.map(({ relation, direction, type, connections }) => ({
        relation,
        direction,
        type,
        ids: connections.map(({ ki }) => ki.id),
      }))
    ).toEqual([
      { relation: 'sells_in', direction: 'outgoing', type: 'entity.region', ids: ['r1'] },
      { relation: 'supplies', direction: 'outgoing', type: 'entity.brand', ids: ['a'] },
      {
        relation: 'supplies',
        direction: 'outgoing',
        type: 'entity.product_category',
        ids: ['c2', 'c1'],
      },
      { relation: 'supplies', direction: 'incoming', type: 'entity.supplier', ids: ['b'] },
    ]);
  });

  it('labels the relation and the other end type', () => {
    const { connected } = splitKiConnections([
      connection('sells_in', 'outgoing', 'r1', 'entity.sales_region'),
    ]);

    expect(connected[0]).toMatchObject({
      key: 'sells_in|outgoing|entity.sales_region',
      label: 'Sells in',
      typeLabel: 'Sales region',
    });
  });

  it('leaves the type label out when the other end has no type', () => {
    const { connected } = splitKiConnections([connection('supplies', 'outgoing', 'gone')]);

    expect(connected[0].type).toBeUndefined();
    expect(connected[0].typeLabel).toBeUndefined();
  });

  it('groups mentions by fact type, A to Z', () => {
    const { mentions } = splitKiConnections([
      connection('about', 'incoming', 'f3', 'fact.support_issue'),
      connection('about', 'incoming', 'f1', 'fact.pricing'),
      connection('about', 'incoming', 'f2', 'fact.pricing'),
      connection('about', 'incoming', 'f0'),
    ]);

    expect(
      mentions.map(({ typeLabel, connections }) => ({
        typeLabel,
        ids: connections.map(({ ki }) => ki.id),
      }))
    ).toEqual([
      { typeLabel: 'No type', ids: ['f0'] },
      { typeLabel: 'Pricing', ids: ['f1', 'f2'] },
      { typeLabel: 'Support issue', ids: ['f3'] },
    ]);
  });

  it('returns empty lists without connections', () => {
    expect(splitKiConnections([])).toEqual({ connected: [], mentions: [] });
  });
});

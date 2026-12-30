/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiConnection } from '../../../../../../common/http_api/knowledge_indicators';
import { getKiRelationLabel, splitKiConnections } from './ki_connections_helpers';

const connection = (relation: string, id: string, type?: string): KiConnection => ({
  relationship: { id: `rel-${id}` },
  relation,
  direction: 'outgoing',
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
  it('puts about relationships to a fact under mentions and the rest under connected', () => {
    const { connected, mentions } = splitKiConnections([
      connection('about', 'fact-1', 'fact.pricing'),
      connection('about', 'entity-1', 'entity.supplier'),
      connection('supplies', 'cat-1', 'entity.product_category'),
    ]);

    expect(mentions.map((group) => group.connections.map(({ ki }) => ki.id))).toEqual([['fact-1']]);
    expect(connected.map((group) => group.connections.map(({ ki }) => ki.id))).toEqual([
      ['entity-1'],
      ['cat-1'],
    ]);
  });

  it('groups connected by relation and the other end type, in that order', () => {
    const { connected } = splitKiConnections([
      connection('supplies', 'b', 'entity.supplier'),
      connection('sells_in', 'r1', 'entity.region'),
      connection('supplies', 'c2', 'entity.product_category'),
      connection('supplies', 'a', 'entity.brand'),
      connection('supplies', 'c1', 'entity.product_category'),
    ]);

    expect(
      connected.map(({ relation, type, connections }) => ({
        relation,
        type,
        ids: connections.map(({ ki }) => ki.id),
      }))
    ).toEqual([
      { relation: 'sells_in', type: 'entity.region', ids: ['r1'] },
      { relation: 'supplies', type: 'entity.brand', ids: ['a'] },
      { relation: 'supplies', type: 'entity.product_category', ids: ['c2', 'c1'] },
      { relation: 'supplies', type: 'entity.supplier', ids: ['b'] },
    ]);
  });

  it('labels the relation and the other end type', () => {
    const { connected } = splitKiConnections([connection('sells_in', 'r1', 'entity.sales_region')]);

    expect(connected[0]).toMatchObject({
      key: 'sells_in|entity.sales_region',
      label: 'Sells in',
      typeLabel: 'Sales region',
    });
  });

  it('leaves the type label out when the other end has no type', () => {
    const { connected } = splitKiConnections([connection('supplies', 'gone')]);

    expect(connected[0].type).toBeUndefined();
    expect(connected[0].typeLabel).toBeUndefined();
  });

  it('groups mentions by fact type, A to Z', () => {
    const { mentions } = splitKiConnections([
      connection('about', 'f3', 'fact.support_issue'),
      connection('about', 'f1', 'fact.pricing'),
      connection('about', 'f2', 'fact.pricing'),
    ]);

    expect(
      mentions.map(({ typeLabel, connections }) => ({
        typeLabel,
        ids: connections.map(({ ki }) => ki.id),
      }))
    ).toEqual([
      { typeLabel: 'Pricing', ids: ['f1', 'f2'] },
      { typeLabel: 'Support issue', ids: ['f3'] },
    ]);
  });

  it('returns empty lists without connections', () => {
    expect(splitKiConnections([])).toEqual({ connected: [], mentions: [] });
  });
});

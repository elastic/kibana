/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { makeTypeNode } from '../canvas/hover_card/test_utils';
import { toLayout } from '../layout/pack_layout';
import { getKiConnectionDestination } from './get_ki_connection_destination';

const layout = toLayout([
  makeTypeNode({ id: 'type:entity.service', groupId: 'entity', key: 'entity.service' }),
]);

describe('getKiConnectionDestination', () => {
  it('points at the KI inside its type', () => {
    expect(getKiConnectionDestination({ id: 'ki-1', type: 'entity.service' }, layout)).toEqual({
      focusId: 'type:entity.service',
      kiNodeId: 'ki:ki-1',
    });
  });

  it.each([
    ['has no type', { id: 'ki-1' }],
    ['is deleted', { id: 'ki-1', type: 'entity.service', status: 'deleted' as const }],
    ['has a type the graph does not draw', { id: 'ki-1', type: 'entity.missing' }],
  ])('is undefined when the KI %s', (_, ki) => {
    expect(getKiConnectionDestination(ki, layout)).toBeUndefined();
  });
});

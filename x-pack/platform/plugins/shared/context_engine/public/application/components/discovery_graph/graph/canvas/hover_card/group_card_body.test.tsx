/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import React from 'react';
import { FACT_TYPE_PREFIX } from '../../../../../../../common/dreaming';
import type { DiscoveryNode } from '../../../types';
import { getNodeId } from '../../../helpers';
import { toLayout } from '../../layout/pack_layout';
import { GroupCardBody } from './group_card_body';
import { AI_INDEX_ID, makeGroupNode, makeTypeNode, renderWithProviders } from './test_utils';

const groupNodeId = getNodeId('group', 'fact');

const renderGroupCard = (nodes: DiscoveryNode[]) => {
  const group = nodes.find((node) => node.level === 'group');
  if (group === undefined) {
    throw new Error('layout nodes must include a group');
  }
  return renderWithProviders(
    <GroupCardBody node={group} layout={toLayout(nodes)} aiIndexId={AI_INDEX_ID} />
  );
};

describe('GroupCardBody', () => {
  it('lists type rows sorted by count descending with label tie-break', () => {
    renderGroupCard([
      makeGroupNode({ id: groupNodeId, label: 'facts', count: 30 }),
      makeTypeNode({
        id: getNodeId('type', `${FACT_TYPE_PREFIX}low`),
        key: `${FACT_TYPE_PREFIX}low`,
        label: 'low',
        count: 1,
        parentId: groupNodeId,
      }),
      makeTypeNode({
        id: getNodeId('type', `${FACT_TYPE_PREFIX}high`),
        key: `${FACT_TYPE_PREFIX}high`,
        label: 'high',
        count: 20,
        parentId: groupNodeId,
      }),
      makeTypeNode({
        id: getNodeId('type', `${FACT_TYPE_PREFIX}beta`),
        key: `${FACT_TYPE_PREFIX}beta`,
        label: 'beta',
        count: 10,
        parentId: groupNodeId,
      }),
      makeTypeNode({
        id: getNodeId('type', `${FACT_TYPE_PREFIX}alpha`),
        key: `${FACT_TYPE_PREFIX}alpha`,
        label: 'alpha',
        count: 10,
        parentId: groupNodeId,
      }),
    ]);

    const rowLabels = screen.getAllByText(/^(high|alpha|beta|low)$/);
    expect(rowLabels.map((el) => el.textContent)).toEqual(['high', 'alpha', 'beta', 'low']);
    expect(screen.getByText('20')).toBeInTheDocument();
  });

  it('shows the five largest type rows and a "+N more" footer for the rest', () => {
    const group = makeGroupNode({ id: groupNodeId, label: 'facts', count: 100 });

    renderWithProviders(
      <GroupCardBody
        node={group}
        layout={toLayout([
          group,
          ...Array.from({ length: 6 }, (_, index) =>
            makeTypeNode({
              id: getNodeId('type', `${FACT_TYPE_PREFIX}t${index}`),
              key: `${FACT_TYPE_PREFIX}t${index}`,
              label: `t${index}`,
              count: 6 - index,
              parentId: groupNodeId,
            })
          ),
        ])}
        aiIndexId={AI_INDEX_ID}
      />
    );

    expect(screen.getByText('+1 more')).toBeInTheDocument();
    expect(screen.queryByText('t5')).not.toBeInTheDocument();
    const typeRowLabels = screen.getAllByText(/^t[0-4]$/);
    expect(typeRowLabels).toHaveLength(5);
  });

  it('shows all five type rows with no footer when the group has exactly five type children', () => {
    const group = makeGroupNode({ id: groupNodeId, label: 'facts', count: 100 });

    renderWithProviders(
      <GroupCardBody
        node={group}
        layout={toLayout([
          group,
          ...Array.from({ length: 5 }, (_, index) =>
            makeTypeNode({
              id: getNodeId('type', `${FACT_TYPE_PREFIX}t${index}`),
              key: `${FACT_TYPE_PREFIX}t${index}`,
              label: `t${index}`,
              count: 5 - index,
              parentId: groupNodeId,
            })
          ),
        ])}
        aiIndexId={AI_INDEX_ID}
      />
    );

    expect(screen.queryByText(/more/i)).toBeNull();
    const typeRowLabels = screen.getAllByText(/^t[0-4]$/);
    expect(typeRowLabels).toHaveLength(5);
  });

  it('renders no type rows when the group has no type children', () => {
    renderGroupCard([makeGroupNode({ id: groupNodeId, label: 'facts', count: 12 })]);

    expect(screen.queryByText('20')).not.toBeInTheDocument();
  });
});

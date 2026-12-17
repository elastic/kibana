/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import React from 'react';
import { FACT_TYPE_PREFIX } from '../../../../../../../common/dreaming';
import { getNodeId } from '../../../helpers';
import type { DiscoveryNode } from '../../../types';
import { GroupCardBody } from './group_card_body';
import { buildLayout, renderHoverCard } from './test_utils';

const groupNodeId = getNodeId('group', 'fact');

const groupNode = (overrides: Partial<DiscoveryNode> = {}): DiscoveryNode => ({
  id: groupNodeId,
  level: 'group',
  groupId: 'fact',
  key: 'fact',
  label: 'facts',
  count: 12,
  cx: 0,
  cy: 0,
  r: 40,
  ...overrides,
});

const typeNode = (name: string, count: number, label?: string): DiscoveryNode => ({
  id: getNodeId('type', `${FACT_TYPE_PREFIX}${name}`),
  level: 'type',
  groupId: 'fact',
  key: `${FACT_TYPE_PREFIX}${name}`,
  parentId: groupNodeId,
  label: label ?? name,
  count,
  cx: 0,
  cy: 0,
  r: 10,
});

describe('GroupCardBody', () => {
  it('lists type rows sorted by count descending with label tie-break', () => {
    const layout = buildLayout([
      groupNode({ label: 'facts', count: 30 }),
      typeNode('low', 1),
      typeNode('high', 20),
      typeNode('beta', 10, 'beta'),
      typeNode('alpha', 10, 'alpha'),
    ]);

    renderHoverCard({
      layout,
      children: <GroupCardBody node={groupNode({ label: 'facts', count: 12 })} />,
    });

    expect(screen.getByText('facts')).toHaveStyle({ textTransform: 'capitalize' });
    const subtitle = screen.getByText('12 documents');
    expect(subtitle).toBeInTheDocument();
    expect(subtitle.textContent).not.toMatch(/\btypes?\b/i);

    const rowLabels = screen.getAllByText(/^(high|alpha|beta|low)$/);
    expect(rowLabels.map((el) => el.textContent)).toEqual(['high', 'alpha', 'beta', 'low']);
    rowLabels.forEach((label) => {
      expect(label).toHaveStyle({ textTransform: 'capitalize' });
    });
    expect(screen.getByText('20')).toBeInTheDocument();
  });

  it('shows at most five type rows with no more-types footer', () => {
    const layout = buildLayout([
      groupNode({ label: 'facts', count: 100 }),
      ...Array.from({ length: 6 }, (_, index) => typeNode(`t${index}`, 6 - index)),
    ]);

    renderHoverCard({
      layout,
      children: <GroupCardBody node={groupNode({ label: 'facts', count: 100 })} />,
    });

    expect(screen.getByText('100 documents')).toBeInTheDocument();
    expect(screen.queryByText(/more/i)).toBeNull();
    expect(screen.queryByText('t5')).not.toBeInTheDocument();
    const typeRowLabels = screen.getAllByText(/^t[0-4]$/);
    expect(typeRowLabels).toHaveLength(5);
  });

  it('uses singular document phrasing in the subtitle', () => {
    const layout = buildLayout([
      groupNode({ label: 'skills', count: 1 }),
      typeNode('only', 1, 'topic'),
    ]);

    renderHoverCard({
      layout,
      children: <GroupCardBody node={groupNode({ label: 'skills', count: 1 })} />,
    });

    const subtitle = screen.getByText('1 document');
    expect(subtitle).toBeInTheDocument();
    expect(subtitle.textContent).not.toMatch(/\btypes?\b/i);
    expect(screen.getByText('topic')).toHaveStyle({ textTransform: 'capitalize' });
    expect(screen.getByText('1')).toBeInTheDocument();
  });

  it('shows zero documents when group count is missing or zero', () => {
    const undefinedCountNode = groupNode({ label: 'facts', count: undefined });
    renderHoverCard({
      layout: buildLayout([undefinedCountNode]),
      children: <GroupCardBody node={undefinedCountNode} />,
    });
    expect(screen.getByText('0 documents')).toBeInTheDocument();

    const zeroCountNode = groupNode({ label: 'facts', count: 0 });
    renderHoverCard({
      layout: buildLayout([zeroCountNode]),
      children: <GroupCardBody node={zeroCountNode} />,
    });
    expect(screen.getAllByText('0 documents')).toHaveLength(2);
  });

  it('capitalizes the group title and type row labels via CSS', () => {
    const layout = buildLayout([
      groupNode({ label: 'facts', count: 5 }),
      typeNode('topic', 5, 'topic'),
    ]);

    renderHoverCard({
      layout,
      children: <GroupCardBody node={groupNode({ label: 'facts', count: 5 })} />,
    });

    expect(screen.getByText('facts')).toHaveStyle({ textTransform: 'capitalize' });
    expect(screen.getByText('topic')).toHaveStyle({ textTransform: 'capitalize' });
  });
});

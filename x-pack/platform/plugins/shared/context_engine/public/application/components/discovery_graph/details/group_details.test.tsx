/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import {
  makeGroupNode,
  makeTypeNode,
  renderWithProviders,
} from '../graph/canvas/hover_card/test_utils';
import { toLayout } from '../graph/layout/pack_layout';
import { getNodeId } from '../helpers';
import { GroupDetails } from './group_details';

const groupNodeId = getNodeId('group', 'fact');

describe('GroupDetails', () => {
  it('mentions the top type only when the group has more than one type', () => {
    const group = makeGroupNode({ id: groupNodeId, count: 30 });
    const singleTypeLayout = toLayout([
      group,
      makeTypeNode({
        id: getNodeId('type', `${FACT_TYPE_PREFIX}only`),
        key: `${FACT_TYPE_PREFIX}only`,
        label: 'Only',
        count: 30,
        parentId: groupNodeId,
      }),
    ]);

    renderWithProviders(
      <GroupDetails layout={singleTypeLayout} node={group} onFocusChange={jest.fn()} />
    );

    expect(screen.queryByText(/mostly/i)).toBeNull();

    renderWithProviders(
      <GroupDetails
        layout={toLayout([
          group,
          makeTypeNode({
            id: getNodeId('type', `${FACT_TYPE_PREFIX}high`),
            key: `${FACT_TYPE_PREFIX}high`,
            label: 'High',
            count: 20,
            parentId: groupNodeId,
          }),
          makeTypeNode({
            id: getNodeId('type', `${FACT_TYPE_PREFIX}low`),
            key: `${FACT_TYPE_PREFIX}low`,
            label: 'Low',
            count: 10,
            parentId: groupNodeId,
          }),
        ])}
        node={group}
        onFocusChange={jest.fn()}
      />
    );

    expect(screen.getByText(/mostly High/i)).toBeInTheDocument();
  });

  it('lists type rows by count and focuses the clicked type', async () => {
    const user = userEvent.setup();
    const onFocusChange = jest.fn();
    const group = makeGroupNode({ id: groupNodeId, count: 30 });
    const highTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}high`);
    const lowTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}low`);

    renderWithProviders(
      <GroupDetails
        layout={toLayout([
          group,
          makeTypeNode({
            id: lowTypeId,
            key: `${FACT_TYPE_PREFIX}low`,
            label: 'Low',
            count: 10,
            parentId: groupNodeId,
          }),
          makeTypeNode({
            id: highTypeId,
            key: `${FACT_TYPE_PREFIX}high`,
            label: 'High',
            count: 20,
            parentId: groupNodeId,
          }),
        ])}
        node={group}
        onFocusChange={onFocusChange}
      />
    );

    const highRow = screen.getByTestId(
      `contextDiscoveryGraphDetailsTypeRow-fact-${FACT_TYPE_PREFIX}high`
    );
    const lowRow = screen.getByTestId(
      `contextDiscoveryGraphDetailsTypeRow-fact-${FACT_TYPE_PREFIX}low`
    );

    expect(highRow.compareDocumentPosition(lowRow)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    await user.click(lowRow);
    expect(onFocusChange).toHaveBeenCalledWith(lowTypeId);
  });
});

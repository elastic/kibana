/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { FACT_TYPE_PREFIX } from '../../../../../../common/dreaming';
import {
  makeGroupNode,
  makeTypeNode,
  renderWithProviders,
} from '../../graph/canvas/hover_card/test_utils';
import { toLayout } from '../../graph/layout/pack_layout';
import { getNodeId } from '../../helpers';
import { GroupView } from './group_view';

const groupNodeId = getNodeId('group', 'fact');

describe('GroupView', () => {
  it('lists type rows by count and focuses the clicked type', async () => {
    const user = userEvent.setup();
    const onFocusChange = jest.fn();
    const group = makeGroupNode({ id: groupNodeId, count: 30 });
    const highTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}high`);
    const lowTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}low`);

    renderWithProviders(
      <GroupView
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

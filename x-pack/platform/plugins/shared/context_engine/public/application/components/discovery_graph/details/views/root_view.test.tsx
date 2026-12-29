/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../../common/dreaming';
import { renderWithProviders } from '../../graph/canvas/hover_card/test_utils';
import { packTypeLayout } from '../../graph/layout/pack_layout';
import { getNodeId } from '../../helpers';
import { RootView } from './root_view';

describe('RootView', () => {
  it('lists group rows in display order and focuses on click', async () => {
    const user = userEvent.setup();
    const onFocusChange = jest.fn();
    const layout = packTypeLayout([
      { type: `${FACT_TYPE_PREFIX}policy`, count: 3 },
      { type: `${ENTITY_TYPE_PREFIX}service`, count: 2 },
      { type: `${FACT_TYPE_PREFIX}query`, count: 1 },
    ]);

    renderWithProviders(<RootView layout={layout} onFocusChange={onFocusChange} />);

    const factRow = screen.getByTestId('contextDiscoveryGraphDetailsGroupRow-fact');
    const entityRow = screen.getByTestId('contextDiscoveryGraphDetailsGroupRow-entity');

    expect(factRow.compareDocumentPosition(entityRow)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    await user.click(entityRow);
    expect(onFocusChange).toHaveBeenCalledWith(getNodeId('group', 'entity'));

    await user.click(factRow);
    expect(onFocusChange).toHaveBeenCalledWith(getNodeId('group', 'fact'));
  });
});

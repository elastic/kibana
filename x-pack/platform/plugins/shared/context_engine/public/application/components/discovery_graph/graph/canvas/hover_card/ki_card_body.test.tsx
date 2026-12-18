/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import React from 'react';
import { toLayout } from '../../layout/pack_layout';
import { KiCardBody } from './ki_card_body';
import { AI_INDEX_ID, makeKiNode, makeTypeNode, renderWithProviders } from './test_utils';

const layout = toLayout([makeTypeNode({ label: 'topic' })]);
const layoutWithoutParentType = toLayout([]);

const renderKiCard = (cardLayout = layout): ReturnType<typeof renderWithProviders> =>
  renderWithProviders(
    <KiCardBody node={makeKiNode({ label: 'Tokyo' })} layout={cardLayout} aiIndexId={AI_INDEX_ID} />
  );

describe('KiCardBody', () => {
  it('shows the title and the parent type as subtitle', () => {
    renderKiCard();

    expect(screen.getByText('Tokyo')).toBeInTheDocument();
    expect(screen.getByText('topic')).toBeInTheDocument();
  });

  it('shows only the title when the parent type is missing from the layout', () => {
    renderKiCard(layoutWithoutParentType);

    expect(screen.getByText('Tokyo')).toBeInTheDocument();
    expect(screen.queryByText('topic')).not.toBeInTheDocument();
  });
});

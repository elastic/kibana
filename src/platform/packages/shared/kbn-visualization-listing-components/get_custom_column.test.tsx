/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { render, screen } from '@testing-library/react';
import { getCustomColumn } from './get_custom_column';
import type { VisualizationListItem } from './types';

const renderTypeColumn = (item: VisualizationListItem) =>
  render(getCustomColumn().render(item.typeTitle ?? '', item));

describe('getCustomColumn', () => {
  it('shows a legacy badge next to the type of a legacy item', () => {
    renderTypeColumn({ typeTitle: 'Vega', icon: 'visVega', isLegacy: true });

    expect(screen.getByText('Vega')).toBeInTheDocument();
    expect(screen.getByText('Legacy')).toBeInTheDocument();
  });

  it('shows no legacy badge for other items', () => {
    renderTypeColumn({ typeTitle: 'Vega', icon: 'visVega' });

    expect(screen.queryByText('Legacy')).not.toBeInTheDocument();
  });
});

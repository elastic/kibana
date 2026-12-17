/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import React from 'react';
import type { NodeShape } from '../../levels';
import { LegendShape } from './legend_shape';

const LEGEND_SHAPE_FIGURE_TEST_SUBJ = 'contextDiscoveryGraphLegendShapeFigure';
const LEGEND_DOT_ICON_TEST_SUBJ = 'contextDiscoveryGraphLegendDotIcon';

const renderWithEui = (ui: React.ReactElement) => render(<EuiProvider>{ui}</EuiProvider>);

const slotTestSubj = (shape: NodeShape) => `contextDiscoveryGraphLegendShape-${shape}`;

describe('LegendShape', () => {
  it.each<NodeShape>(['circle', 'diamond'])(
    'renders %s as a non-interactive figure inside an aria-hidden slot',
    (shape) => {
      renderWithEui(<LegendShape shape={shape} />);

      const slot = screen.getByTestId(slotTestSubj(shape));
      expect(slot).toHaveAttribute('aria-hidden', 'true');
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.getByTestId(LEGEND_SHAPE_FIGURE_TEST_SUBJ)).toBeInTheDocument();
      expect(screen.queryByTestId(LEGEND_DOT_ICON_TEST_SUBJ)).not.toBeInTheDocument();
    }
  );

  it('renders dot as an EUI dot icon with no figure inside an aria-hidden slot', () => {
    renderWithEui(<LegendShape shape="dot" />);

    const slot = screen.getByTestId(slotTestSubj('dot'));
    expect(slot).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByTestId(LEGEND_DOT_ICON_TEST_SUBJ)).toBeInTheDocument();
    expect(screen.queryByTestId(LEGEND_SHAPE_FIGURE_TEST_SUBJ)).not.toBeInTheDocument();
  });
});

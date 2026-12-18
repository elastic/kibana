/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { LegendSwatch } from './legend_swatch';

const SWATCH_TEST_SUBJ = 'contextDiscoveryGraphLegendSwatch';

const renderWithEui = (ui: React.ReactElement) => render(<EuiProvider>{ui}</EuiProvider>);

describe('LegendSwatch', () => {
  it('renders a swatch with the given color inside an aria-hidden slot', () => {
    const color = 'rgb(255, 0, 0)';
    renderWithEui(<LegendSwatch color={color} data-test-subj={SWATCH_TEST_SUBJ} />);

    const swatch = screen.getByTestId(SWATCH_TEST_SUBJ);
    expect(swatch).toHaveStyle({ backgroundColor: color });
    expect(swatch.closest('[aria-hidden="true"]')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

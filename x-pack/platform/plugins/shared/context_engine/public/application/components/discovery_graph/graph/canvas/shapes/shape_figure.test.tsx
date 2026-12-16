/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { ShapeFigure } from './shape_figure';

const renderShapeFigure = (props: React.ComponentProps<typeof ShapeFigure>) =>
  render(
    <EuiProvider>
      <ShapeFigure {...props} />
    </EuiProvider>
  );

describe('ShapeFigure', () => {
  it('renders a button when isInteractive', () => {
    renderShapeFigure({
      shape: 'circle',
      color: '#000',
      borderWidth: '1px',
      isInteractive: true,
      'aria-label': 'Test shape',
    });

    expect(screen.getByRole('button', { name: 'Test shape' })).toBeInTheDocument();
  });

  it('renders a div without a button when not interactive', () => {
    renderShapeFigure({
      shape: 'circle',
      color: '#000',
      borderWidth: '1px',
      isInteractive: false,
    });

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('forwards aria-label on interactive shapes', () => {
    renderShapeFigure({
      shape: 'diamond',
      color: '#111',
      borderWidth: '2px',
      isInteractive: true,
      'aria-label': 'Diamond node',
    });

    expect(screen.getByRole('button', { name: 'Diamond node' })).toBeInTheDocument();
  });

  it('renders circle and diamond without throwing', () => {
    const { rerender } = renderShapeFigure({
      shape: 'circle',
      color: '#000',
      borderWidth: '1px',
    });

    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    rerender(
      <EuiProvider>
        <ShapeFigure shape="diamond" color="#000" borderWidth="1px" />
      </EuiProvider>
    );

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

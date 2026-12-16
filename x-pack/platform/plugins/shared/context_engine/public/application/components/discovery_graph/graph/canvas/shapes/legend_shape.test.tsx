/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { LegendShape, LegendSwatch } from './legend_shape';

const renderWithEui = (ui: React.ReactElement) => render(<EuiProvider>{ui}</EuiProvider>);

const getAriaHiddenRoot = (container: HTMLElement): HTMLElement | null =>
  container.querySelector('[aria-hidden="true"]');

describe('LegendShape', () => {
  it('renders circle as a non-interactive figure inside an aria-hidden slot', () => {
    const { container } = renderWithEui(<LegendShape shape="circle" />);

    expect(getAriaHiddenRoot(container)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(container.querySelector('[data-euiicon-type]')).not.toBeInTheDocument();
  });

  it('renders diamond as a non-interactive figure inside an aria-hidden slot', () => {
    const { container } = renderWithEui(<LegendShape shape="diamond" />);

    expect(getAriaHiddenRoot(container)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(container.querySelector('[data-euiicon-type]')).not.toBeInTheDocument();
  });

  it('renders dot as an Eui dot icon with no figure inside an aria-hidden slot', () => {
    const { container } = renderWithEui(<LegendShape shape="dot" />);

    expect(getAriaHiddenRoot(container)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(container.querySelector('[data-euiicon-type="dot"]')).toBeInTheDocument();
  });
});

describe('LegendSwatch', () => {
  it('renders a swatch with the given color inside an aria-hidden slot', () => {
    const color = 'rgb(255, 0, 0)';
    const { container } = renderWithEui(<LegendSwatch color={color} />);

    const slot = getAriaHiddenRoot(container);
    expect(slot).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    const swatch = slot?.firstElementChild;
    expect(swatch).toHaveStyle({ backgroundColor: color });
  });
});

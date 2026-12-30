/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider, useEuiTheme } from '@elastic/eui';
import { render, renderHook, screen, within } from '@testing-library/react';
import React from 'react';
import { GROUP_COLORS, GROUPS } from '../levels';
import { DiscoveryGraphLegend } from './discovery_graph_legend';

const euiWrapper = ({ children }: { children: React.ReactNode }) => (
  <EuiProvider>{children}</EuiProvider>
);

const renderLegend = () => render(<DiscoveryGraphLegend />, { wrapper: euiWrapper });

describe('DiscoveryGraphLegend', () => {
  it('renders the legend panel with group role and accessible name', () => {
    renderLegend();

    const legend = screen.getByTestId('contextDiscoveryGraphLegend');
    expect(legend).toHaveAttribute('role', 'group');
    expect(legend).toHaveAccessibleName('Graph legend');
  });

  it('shows shape rows for Group, Type, and Knowledge document with matching shape indicators', () => {
    renderLegend();

    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    const groupRow = screen.getByTestId('contextDiscoveryGraphLegendShapeRow-group');
    within(groupRow).getByText('Group');
    within(groupRow).getByTestId('contextDiscoveryGraphLegendShape-circle');
    expect(
      within(groupRow).getByTestId('contextDiscoveryGraphLegendShapeFigure')
    ).toBeInTheDocument();
    expect(
      within(groupRow).queryByTestId('contextDiscoveryGraphLegendDotIcon')
    ).not.toBeInTheDocument();

    const typeRow = screen.getByTestId('contextDiscoveryGraphLegendShapeRow-type');
    within(typeRow).getByText('Type');
    within(typeRow).getByTestId('contextDiscoveryGraphLegendShape-diamond');
    expect(
      within(typeRow).getByTestId('contextDiscoveryGraphLegendShapeFigure')
    ).toBeInTheDocument();
    expect(
      within(typeRow).queryByTestId('contextDiscoveryGraphLegendDotIcon')
    ).not.toBeInTheDocument();

    const kiRow = screen.getByTestId('contextDiscoveryGraphLegendShapeRow-ki');
    within(kiRow).getByText('Knowledge document');
    within(kiRow).getByTestId('contextDiscoveryGraphLegendShape-dot');
    expect(within(kiRow).getByTestId('contextDiscoveryGraphLegendDotIcon')).toBeInTheDocument();
    expect(
      within(kiRow).queryByTestId('contextDiscoveryGraphLegendShapeFigure')
    ).not.toBeInTheDocument();
  });

  it('shows one row per group with labels and matching swatch colors', () => {
    const { result: themeResult } = renderHook(() => useEuiTheme(), { wrapper: euiWrapper });
    renderLegend();

    const { euiTheme } = themeResult.current;

    GROUPS.forEach(({ id, getLabel }) => {
      const row = screen.getByTestId(`contextDiscoveryGraphLegendGroupRow-${id}`);
      within(row).getByText(getLabel());
      const swatch = within(row).getByTestId(`contextDiscoveryGraphLegendSwatch-${id}`);
      expect(swatch).toHaveStyle({ backgroundColor: GROUP_COLORS[id](euiTheme) });
    });
  });
});

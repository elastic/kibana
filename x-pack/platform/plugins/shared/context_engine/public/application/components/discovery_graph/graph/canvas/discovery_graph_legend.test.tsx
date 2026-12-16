/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider, useEuiTheme } from '@elastic/eui';
import { render, renderHook, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import React from 'react';
import { GROUP_COLORS, GROUPS } from '../levels';
import { DiscoveryGraphLegend } from './discovery_graph_legend';

const euiWrapper = ({ children }: { children: React.ReactNode }) => (
  <EuiProvider>{children}</EuiProvider>
);

const renderLegend = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <DiscoveryGraphLegend />
      </I18nProvider>
    </EuiProvider>
  );

const getLabelRow = (label: string): HTMLElement => {
  const text = screen.getByText(label);
  const row = text.parentElement?.parentElement;
  if (!row) {
    throw new Error(`Expected a row for label "${label}"`);
  }
  return row;
};

describe('DiscoveryGraphLegend', () => {
  it('renders the legend panel with group role and accessible name', () => {
    renderLegend();

    const legend = screen.getByTestId('contextDiscoveryGraphLegend');
    expect(legend).toHaveAttribute('role', 'group');
    expect(legend).toHaveAccessibleName('Graph legend');
  });

  it('shows shape rows for Group, Type, and Knowledge document', () => {
    renderLegend();

    expect(screen.getByText('Group')).toBeInTheDocument();
    expect(screen.getByText('Type')).toBeInTheDocument();
    expect(screen.getByText('Knowledge document')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('renders circle and diamond shape rows without dot icons', () => {
    renderLegend();

    const groupRow = getLabelRow('Group');
    const typeRow = getLabelRow('Type');

    expect(groupRow.querySelector('[data-euiicon-type]')).not.toBeInTheDocument();
    expect(typeRow.querySelector('[data-euiicon-type]')).not.toBeInTheDocument();
  });

  it('renders the knowledge document row with a dot icon', () => {
    renderLegend();

    const kiRow = getLabelRow('Knowledge document');
    expect(kiRow.querySelector('[data-euiicon-type="dot"]')).toBeInTheDocument();
  });

  it('shows one row per group with labels and matching swatch colors', () => {
    const { result: themeResult } = renderHook(() => useEuiTheme(), { wrapper: euiWrapper });
    renderLegend();

    const { euiTheme } = themeResult.current;

    GROUPS.forEach(({ id, getLabel }) => {
      const label = getLabel();
      expect(screen.getByText(label)).toBeInTheDocument();

      const row = getLabelRow(label);
      const swatch = row.querySelector('[aria-hidden="true"] div');
      expect(swatch).toHaveStyle({ backgroundColor: GROUP_COLORS[id](euiTheme) });
    });
  });
});

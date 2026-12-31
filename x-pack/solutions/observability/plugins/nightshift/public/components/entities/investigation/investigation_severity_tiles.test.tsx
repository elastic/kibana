/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import React from 'react';
import { InvestigationSeverityTiles } from './investigation_severity_tiles';

const renderTiles = ({
  isLoading,
  severityCounts = { critical: 2, high: 1, medium: 0, low: 0 },
  failedSeverityCounts = { critical: 0, high: 0, medium: 0, low: 0 },
  incompleteSeverityCounts = { critical: 0, high: 0, medium: 0, low: 0 },
  presentSeverities = new Set(['critical', 'high'] as const),
  scrollableSeverities = new Set(['critical', 'high'] as const),
  newCounts,
  onSeverityClick = jest.fn(),
}: {
  isLoading: boolean;
  severityCounts?: { critical: number; high: number; medium: number; low: number };
  failedSeverityCounts?: { critical: number; high: number; medium: number; low: number };
  incompleteSeverityCounts?: { critical: number; high: number; medium: number; low: number };
  presentSeverities?: ReadonlySet<'critical' | 'high' | 'medium' | 'low'>;
  scrollableSeverities?: ReadonlySet<'critical' | 'high' | 'medium' | 'low'>;
  newCounts?: { critical: number; high: number; medium: number; low: number };
  onSeverityClick?: jest.Mock;
}) =>
  render(
    <I18nProvider>
      <InvestigationSeverityTiles
        severityCounts={severityCounts}
        failedSeverityCounts={failedSeverityCounts}
        incompleteSeverityCounts={incompleteSeverityCounts}
        presentSeverities={presentSeverities}
        scrollableSeverities={scrollableSeverities}
        newCounts={newCounts}
        isLoading={isLoading}
        onSeverityClick={onSeverityClick}
      />
    </I18nProvider>
  );

describe('InvestigationSeverityTiles', () => {
  it('shows a loading placeholder in place of every count while loading, so none shows a stale number', () => {
    renderTiles({ isLoading: true });

    for (const severity of ['critical', 'high', 'medium', 'low']) {
      expect(screen.queryByTestId(`nightshiftSeverityTileCount-${severity}`)).toBeNull();
      expect(screen.getByTestId(`nightshiftSeverityTileLoading-${severity}`)).toBeInTheDocument();
    }
  });

  it('shows every count once loaded', () => {
    renderTiles({ isLoading: false });

    expect(screen.getByTestId('nightshiftSeverityTileCount-critical')).toHaveTextContent('2');
    expect(screen.getByTestId('nightshiftSeverityTileCount-medium')).toHaveTextContent('0');
  });

  it('marks only the tiers that hold a failed investigation', () => {
    renderTiles({
      isLoading: false,
      failedSeverityCounts: { critical: 1, high: 0, medium: 0, low: 0 },
    });

    expect(screen.getByTestId('nightshiftSeverityTileFailedDot-critical')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftSeverityTileFailedDot-high')).toBeNull();
  });

  it('shows one dot per tier: new results, then failed, then incomplete', () => {
    renderTiles({
      isLoading: false,
      severityCounts: { critical: 3, high: 2, medium: 0, low: 1 },
      newCounts: { critical: 1, high: 0, medium: 0, low: 0 },
      failedSeverityCounts: { critical: 1, high: 1, medium: 0, low: 0 },
      incompleteSeverityCounts: { critical: 1, high: 1, medium: 0, low: 1 },
    });
    const dotsOf = (severity: string) =>
      ['New', 'FailedDot', 'IncompleteDot'].filter((dot) =>
        screen.queryByTestId(`nightshiftSeverityTile${dot}-${severity}`)
      );

    expect(dotsOf('critical')).toEqual(['New']);
    expect(dotsOf('high')).toEqual(['FailedDot']);
    expect(dotsOf('low')).toEqual(['IncompleteDot']);
  });

  it('keeps a filtered-to-zero tier filled when it was present before the filter', () => {
    renderTiles({
      isLoading: false,
      severityCounts: { critical: 0, high: 1, medium: 0, low: 9 },
      // Medium exists unfiltered; Critical never did. Search hid Medium's section.
      presentSeverities: new Set(['high', 'medium', 'low']),
      scrollableSeverities: new Set(['high', 'low']),
    });

    expect(screen.getByTestId('nightshiftSeverityTile-medium')).toHaveAttribute(
      'data-tile-state',
      'present'
    );
    expect(screen.getByTestId('nightshiftSeverityTile-critical')).toHaveAttribute(
      'data-tile-state',
      'muted'
    );
    expect(screen.getByTestId('nightshiftSeverityTile-high')).toHaveAttribute(
      'data-tile-state',
      'interactive'
    );
  });

  it('does not scroll from a present-but-empty tile with no section on screen', () => {
    const onSeverityClick = jest.fn();
    renderTiles({
      isLoading: false,
      severityCounts: { critical: 0, high: 1, medium: 0, low: 0 },
      presentSeverities: new Set(['high', 'medium']),
      scrollableSeverities: new Set(['high']),
      onSeverityClick,
    });

    fireEvent.click(screen.getByTestId('nightshiftSeverityTile-medium'));
    expect(onSeverityClick).not.toHaveBeenCalled();
  });

  it('marks a tile holding new investigation results with a dot, but not a zero or loading one', () => {
    const newCounts = { critical: 0, high: 2, medium: 1, low: 0 };
    const { rerender } = renderTiles({
      isLoading: false,
      severityCounts: { critical: 2, high: 3, medium: 0, low: 0 },
      newCounts,
    });

    expect(screen.getByTestId('nightshiftSeverityTileNew-high')).toHaveTextContent(
      '2 new investigation results'
    );
    expect(screen.queryByTestId('nightshiftSeverityTileNew-critical')).toBeNull();
    // A zero count stays muted, even when a stale new count says otherwise.
    expect(screen.queryByTestId('nightshiftSeverityTileNew-medium')).toBeNull();

    rerender(
      <I18nProvider>
        <InvestigationSeverityTiles
          severityCounts={{ critical: 2, high: 3, medium: 0, low: 0 }}
          failedSeverityCounts={{ critical: 0, high: 0, medium: 0, low: 0 }}
          incompleteSeverityCounts={{ critical: 0, high: 0, medium: 0, low: 0 }}
          presentSeverities={new Set(['critical', 'high'])}
          scrollableSeverities={new Set(['critical', 'high'])}
          newCounts={newCounts}
          isLoading
          onSeverityClick={jest.fn()}
        />
      </I18nProvider>
    );
    expect(screen.queryByTestId('nightshiftSeverityTileNew-high')).toBeNull();
  });
});

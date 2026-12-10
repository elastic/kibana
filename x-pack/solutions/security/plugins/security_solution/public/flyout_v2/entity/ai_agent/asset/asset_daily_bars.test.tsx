/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AssetDailyBars } from './asset_daily_bars';

const days = [
  { day: '2026-12-05', withEvidence: 0, withoutEvidence: 1 },
  { day: '2026-12-06', withEvidence: 0, withoutEvidence: 0 },
  { day: '2026-12-07', withEvidence: 1, withoutEvidence: 2 },
];

describe('AssetDailyBars', () => {
  it('names the unit and says each day in words, a day with nothing as zero', () => {
    render(<AssetDailyBars days={days} kind="conversation" onSelect={jest.fn()} />);
    expect(screen.getByText('Conversations per day')).toBeInTheDocument();
    expect(screen.getByTestId('aiAssetDailyBar-2026-12-07')).toHaveAccessibleName(
      /3 conversations, 1 with an alert or finding/
    );
    expect(screen.getByTestId('aiAssetDailyBar-2026-12-06')).toHaveAccessibleName(
      /0 conversations, 0 with/
    );
    expect(screen.getByTestId('aiAssetDailyBar-2026-12-05')).toHaveAccessibleName(
      /1 conversation, 0 with/
    );
  });

  it('calls the sessions what they are when more than one kind is mixed', () => {
    render(<AssetDailyBars days={days} onSelect={jest.fn()} />);
    expect(screen.getByText('Sessions per day')).toBeInTheDocument();
    expect(screen.getByTestId('aiAssetDailyBar-2026-12-07')).toHaveAccessibleName(/3 sessions/);
  });

  it('selects a day by click, clears it by clicking again, and moves between days with the arrow keys', () => {
    const onSelect = jest.fn();
    const { rerender } = render(
      <AssetDailyBars days={days} kind="conversation" onSelect={onSelect} />
    );
    const first = screen.getByTestId('aiAssetDailyBar-2026-12-05');
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(screen.getByTestId('aiAssetDailyBar-2026-12-06')).toHaveFocus();
    fireEvent.keyDown(screen.getByTestId('aiAssetDailyBar-2026-12-06'), { key: 'End' });
    expect(screen.getByTestId('aiAssetDailyBar-2026-12-07')).toHaveFocus();
    fireEvent.click(screen.getByTestId('aiAssetDailyBar-2026-12-07'));
    expect(onSelect).toHaveBeenLastCalledWith('2026-12-07');
    rerender(
      <AssetDailyBars days={days} kind="conversation" selected="2026-12-07" onSelect={onSelect} />
    );
    expect(screen.getByTestId('aiAssetDailyBar-2026-12-07')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    fireEvent.click(screen.getByTestId('aiAssetDailyBar-2026-12-07'));
    expect(onSelect).toHaveBeenLastCalledWith(undefined);
  });
});

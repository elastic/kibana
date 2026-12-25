/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderWithEuiTheme } from '@kbn/test-jest-helpers';

import type { DateRangePickerProps } from '../date_range_picker';
import type { AutoRefreshSettings } from '../types';
import { DateRangePickerProvider } from '../date_range_picker_context';
import { DateRangePickerPanelNavigationProvider } from '../date_range_picker_panel_navigation';
import { MainPanel, type PresetsRecentTabId } from './main_panel';

const renderMainPanel = (
  props: Partial<DateRangePickerProps> = {},
  selectedTabId: PresetsRecentTabId = 'presets'
) =>
  renderWithEuiTheme(
    <DateRangePickerProvider
      defaultValue="-15m"
      onChange={() => {}}
      settings={{ roundRelativeTime: false }}
      onSettingsChange={() => {}}
      {...props}
    >
      <DateRangePickerPanelNavigationProvider defaultPanelId="main" panelDescriptors={[]}>
        <MainPanel selectedTabId={selectedTabId} onSelectedTabChange={() => {}} />
      </DateRangePickerPanelNavigationProvider>
    </DateRangePickerProvider>
  );

describe('MainPanel', () => {
  describe('date limits', () => {
    const presets = [
      { label: 'Last 3 days', start: 'now-3d', end: 'now' },
      { label: 'Last 7 days', start: 'now-7d', end: 'now' },
    ];
    const getPresetButton = (testSubj: string) =>
      within(screen.getByTestId(testSubj)).getByRole('button');

    it('disables the presets outside the limits, and says why', () => {
      renderMainPanel({ presets, minDate: 'now-3d' });

      expect(getPresetButton('dateRangePickerPresetItem-Last_3_days')).not.toHaveAttribute(
        'aria-disabled'
      );
      const outOfRange = getPresetButton('dateRangePickerPresetItem-Last_7_days');
      expect(outOfRange).toHaveAttribute('aria-disabled', 'true');

      fireEvent.mouseOver(outOfRange);
      expect(screen.getByRole('tooltip')).toHaveTextContent('Outside the allowed time range');
    });

    it('does not apply a disabled preset', () => {
      const onChange = jest.fn();
      renderMainPanel({ presets, minDate: 'now-3d', onChange });

      fireEvent.click(getPresetButton('dateRangePickerPresetItem-Last_7_days'));
      expect(onChange).not.toHaveBeenCalled();

      fireEvent.click(getPresetButton('dateRangePickerPresetItem-Last_3_days'));
      expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ isInvalid: false }));
    });

    it('keeps a preset that snaps to the limit enabled', () => {
      renderMainPanel({
        presets: [{ label: 'Today', start: 'now/d', end: 'now/d' }],
        maxDate: 'now',
      });

      expect(getPresetButton('dateRangePickerPresetItem-Today')).not.toHaveAttribute(
        'aria-disabled'
      );
    });

    it('validates recent items by their own bounds when they share a preset label', () => {
      const onChange = jest.fn();
      const preset = {
        start: '2025-01-02T00:00:00.000Z',
        end: '2025-01-04T00:00:00.000Z',
        label: 'Named range',
      };
      const allowedRecent = { ...preset, start: '2025-01-03T00:00:00.000Z' };
      renderMainPanel(
        {
          presets: [preset],
          recent: [{ ...preset, start: '2025-01-01T00:00:00.000Z' }, allowedRecent],
          minDate: preset.start,
          onChange,
        },
        'recent'
      );

      const [outside, inside] = screen
        .getAllByTestId('dateRangePickerPresetItem-Named_range')
        .map((item) => within(item).getByRole('button'));
      expect(outside).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(outside);
      expect(onChange).not.toHaveBeenCalled();

      fireEvent.click(inside);
      const { start, end } = allowedRecent;
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ start, end, startDate: new Date(start), isInvalid: false })
      );
      expect(onChange.mock.lastCall?.[0].value).not.toBe(preset.label);
    });
  });

  describe('auto-refresh', () => {
    const autoRefresh = { isEnabled: false, isPaused: true, intervalMs: 10_000 };

    it('shows the auto-refresh nav item when `onRefresh` and `autoRefresh` are set', () => {
      renderMainPanel({ onRefresh: () => {}, autoRefresh });

      expect(screen.getByTestId('dateRangePickerAutoRefreshNavItem')).toBeInTheDocument();
    });

    it.each<[string, Partial<DateRangePickerProps>]>([
      ['`autoRefresh` is absent', { onRefresh: () => {} }],
      ['`onRefresh` is absent', { autoRefresh }],
    ])('hides the auto-refresh nav item when %s', (_, props) => {
      renderMainPanel(props);

      expect(screen.queryByTestId('dateRangePickerAutoRefreshNavItem')).not.toBeInTheDocument();
    });

    it.each<[string, AutoRefreshSettings]>([
      ['Disabled', { isEnabled: false, isPaused: true, intervalMs: 10_000 }],
      ['Every 10 sec', { isEnabled: true, isPaused: false, intervalMs: 10_000 }],
      ['Every 10 sec', { isEnabled: true, isPaused: true, intervalMs: 10_000 }],
      ['Every 5 min', { isEnabled: true, isPaused: false, intervalMs: 300_000 }],
      ['Every 2 hr', { isEnabled: true, isPaused: false, intervalMs: 7_200_000 }],
      [
        'Every 120 sec',
        { isEnabled: true, isPaused: false, intervalMs: 120_000, intervalDisplayUnit: 's' },
      ],
      [
        'Every 10 sec',
        { isEnabled: true, isPaused: false, intervalMs: 10_000, intervalDisplayUnit: 'm' },
      ],
      [
        'Every 1.5 min',
        { isEnabled: true, isPaused: false, intervalMs: 90_000, intervalDisplayUnit: 'm' },
      ],
    ])('shows "%s" in the auto-refresh badge', (label, value) => {
      renderMainPanel({ onRefresh: () => {}, autoRefresh: value });

      expect(screen.getByTestId('dateRangePickerAutoRefreshBadge')).toHaveTextContent(label);
    });
  });
});

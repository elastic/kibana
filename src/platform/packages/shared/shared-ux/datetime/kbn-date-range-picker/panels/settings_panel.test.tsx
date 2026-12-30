/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithEuiTheme } from '@kbn/test-jest-helpers';

import type { DateRangePickerSettings } from '../types';
import { DateRangePickerProvider } from '../date_range_picker_context';
import { DateRangePickerPanelNavigationProvider } from '../date_range_picker_panel_navigation';
import { SettingsPanel } from './settings_panel';

interface RenderOptions {
  timeZone?: string;
  settings?: DateRangePickerSettings;
  onSettingsChange?: (settings: DateRangePickerSettings) => void;
  dateFormat?: string;
}

const renderSettingsPanel = ({
  timeZone,
  settings = { roundRelativeTime: false },
  onSettingsChange = () => {},
  dateFormat,
}: RenderOptions = {}) =>
  renderWithEuiTheme(
    <DateRangePickerProvider
      defaultValue="-15m"
      onChange={() => {}}
      settings={settings}
      onSettingsChange={onSettingsChange}
      timeZone={timeZone}
      dateFormat={dateFormat}
    >
      <DateRangePickerPanelNavigationProvider
        defaultPanelId={SettingsPanel.PANEL_ID}
        panelDescriptors={[]}
      >
        <SettingsPanel />
      </DateRangePickerPanelNavigationProvider>
    </DateRangePickerProvider>
  );

describe('SettingsPanel', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('time zone description', () => {
    it('names the configured time zone', () => {
      renderSettingsPanel({ timeZone: 'Europe/Amsterdam' });

      expect(screen.getByRole('heading', { name: 'Time zone' })).toBeInTheDocument();
      expect(
        screen.getByText(/Time zone is set to Europe\/Amsterdam \(GMT[+-]\d{2}:\d{2}\)/)
      ).toBeInTheDocument();
    });

    it("names the browser's time zone when timeZone is omitted", () => {
      jest
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({ timeZone: 'Etc/GMT+5' } as Intl.ResolvedDateTimeFormatOptions);
      renderSettingsPanel();

      expect(
        screen.getByText("Time zone is unset. Your browser's default is Etc/GMT+5 (GMT-05:00).")
      ).toBeInTheDocument();
      expect(screen.queryByText(/undefined|null/)).not.toBeInTheDocument();
    });

    it('falls back to a generic message when the browser time zone cannot be resolved', () => {
      jest
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({ timeZone: '' } as Intl.ResolvedDateTimeFormatOptions);
      renderSettingsPanel();

      expect(
        screen.getByText("Time zone is unset. Your browser's default is used.")
      ).toBeInTheDocument();
    });
  });

  describe('time precision', () => {
    it('marks the current precision as selected and reports the one the user picks', async () => {
      const user = userEvent.setup();
      const onSettingsChange = jest.fn();
      renderSettingsPanel({
        settings: { roundRelativeTime: false, timePrecision: 'none' },
        onSettingsChange,
      });

      expect(screen.getByRole('button', { name: 'Minutes', pressed: true })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Seconds' }));

      expect(onSettingsChange).toHaveBeenCalledWith({
        roundRelativeTime: false,
        timePrecision: 's',
      });
    });

    it('cannot be changed while a custom date format is used, but stays focusable', async () => {
      const user = userEvent.setup();
      const onSettingsChange = jest.fn();
      renderSettingsPanel({
        settings: { roundRelativeTime: false, timePrecision: 'none' },
        onSettingsChange,
        dateFormat: 'YYYY-MM-DD HH:mm:ss.SSS',
      });
      const secondsButton = screen.getByRole('button', { name: 'Seconds' });

      expect(secondsButton).toHaveAttribute('aria-disabled', 'true');
      expect(screen.getByRole('button', { name: 'Minutes' })).toHaveAttribute(
        'aria-pressed',
        'false'
      );

      secondsButton.focus();
      expect(secondsButton).toHaveFocus();

      await user.keyboard('{Enter}[Space]');
      expect(onSettingsChange).not.toHaveBeenCalled();
    });

    it('stays editable when the custom date format cannot be used', async () => {
      const user = userEvent.setup();
      const onSettingsChange = jest.fn();
      renderSettingsPanel({
        settings: { roundRelativeTime: false, timePrecision: 'none' },
        onSettingsChange,
        dateFormat: 'MMM D HH:mm',
      });
      const secondsButton = screen.getByRole('button', { name: 'Seconds' });

      expect(secondsButton).not.toHaveAttribute('aria-disabled');

      await user.click(secondsButton);
      expect(onSettingsChange).toHaveBeenCalledWith({
        roundRelativeTime: false,
        timePrecision: 's',
      });
    });
  });

  describe('date format', () => {
    beforeEach(() => {
      jest.useFakeTimers({ now: new Date(2026, 11, 22, 14, 30, 5, 123) });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    /** Reads `textContent`: jsdom pads the inline `<code>` with spaces in accessible descriptions. */
    const getTimePrecisionDescription = (): string | null | undefined => {
      const group = screen.getByRole('group', { name: 'Time precision' });
      const descriptionId = group.getAttribute('aria-describedby') ?? '';
      return document.getElementById(descriptionId)?.textContent;
    };

    it.each([
      ['none', 'Dec 22, 2026, 14:30'],
      ['s', 'Dec 22, 2026, 14:30:05'],
      ['ms', 'Dec 22, 2026, 14:30:05.123'],
    ] as const)('shows the default format at %s precision', (timePrecision, example) => {
      renderSettingsPanel({ settings: { roundRelativeTime: false, timePrecision } });

      expect(getTimePrecisionDescription()).toBe(
        `Dates are shown as ${example}, the default format.`
      );
    });

    it('explains why the precision is fixed by a custom date format', () => {
      renderSettingsPanel({
        settings: { roundRelativeTime: false, timePrecision: 'none' },
        dateFormat: 'DD.MM.YYYY HH:mm',
      });

      expect(getTimePrecisionDescription()).toBe(
        "Dates are shown as 22.12.2026 14:30, a custom format set by your administrator. Time precision cannot be changed because it's determined by the custom format."
      );
    });

    it('shows the pattern of a custom date format that cannot be used', () => {
      renderSettingsPanel({
        settings: { roundRelativeTime: false, timePrecision: 'none' },
        dateFormat: 'DD.MM.YYYY hh:mm',
      });

      expect(getTimePrecisionDescription()).toBe(
        "Dates are shown as Dec 22, 2026, 14:30, the default format. The custom format set by your administrator (DD.MM.YYYY hh:mm) is not compatible with this time picker because it's missing important parts."
      );
    });

    it('leaves out the precision sentence when there is no precision control', () => {
      renderSettingsPanel({ dateFormat: 'DD.MM.YYYY HH:mm' });

      expect(screen.queryByRole('group', { name: 'Time precision' })).not.toBeInTheDocument();
      expect(
        screen.getByText(/, a custom format set by your administrator\.$/)
      ).toBeInTheDocument();
      expect(screen.queryByText(/Time precision cannot be changed/)).not.toBeInTheDocument();
    });
  });
});

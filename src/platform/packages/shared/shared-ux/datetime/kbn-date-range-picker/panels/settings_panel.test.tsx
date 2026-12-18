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
        settings: { roundRelativeTime: false, timePrecision: 'm' },
        onSettingsChange,
      });

      expect(screen.getByRole('button', { name: 'Minutes', pressed: true })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Seconds' }));

      expect(onSettingsChange).toHaveBeenCalledWith({
        roundRelativeTime: false,
        timePrecision: 's',
      });
    });

    it('cannot be changed while a custom date format is used', () => {
      renderSettingsPanel({
        settings: { roundRelativeTime: false, timePrecision: 'm' },
        dateFormat: 'YYYY-MM-DD HH:mm:ss.SSS',
      });

      expect(screen.getByRole('button', { name: 'Seconds' })).toBeDisabled();
      expect(screen.getByText(/custom date format/)).toBeInTheDocument();
    });

    it('stays editable when the custom date format is not used', () => {
      renderSettingsPanel({
        settings: { roundRelativeTime: false, timePrecision: 'm' },
        dateFormat: 'MMM D HH:mm',
      });

      expect(screen.getByRole('button', { name: 'Seconds' })).toBeEnabled();
      expect(screen.queryByText(/custom date format/)).not.toBeInTheDocument();
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState } from 'react';
import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithEuiTheme } from '@kbn/test-jest-helpers';

import type { DateRangePickerProps } from '../date_range_picker';
import { DateRangePickerProvider, useDateRangePickerContext } from '../date_range_picker_context';
import {
  DateRangePickerPanel,
  DateRangePickerPanelNavigationProvider,
  useDateRangePickerPanelNavigation,
} from '../date_range_picker_panel_navigation';
import { customTimeRangePanelTexts } from '../translations';
import { CustomTimeRangePanel } from './custom_time_range_panel';

interface RenderPanelProps {
  defaultValue?: string;
  dateFormat?: string;
  onChange?: DateRangePickerProps['onChange'];
  onPresetSave?: DateRangePickerProps['onPresetSave'];
  minDate?: DateRangePickerProps['minDate'];
  maxDate?: DateRangePickerProps['maxDate'];
  /** Renders a button that hands the provider a new `presets` array identity. */
  withPresetsBump?: boolean;
  /** Label of the preset the bump button hands the provider. */
  presetsBumpLabel?: string;
  presetsBumpStart?: string;
}

const OpenCustomPanelButton = () => {
  const { navigateTo } = useDateRangePickerPanelNavigation();

  return (
    <button
      type="button"
      data-test-subj="openCustomTimeRangePanelButton"
      onClick={() => navigateTo(CustomTimeRangePanel.PANEL_ID)}
    >
      Open custom panel
    </button>
  );
};

/** Reads the current context text value so tests can assert what the input would show. */
const CurrentTextProbe = () => {
  const { text } = useDateRangePickerContext();
  return <output data-test-subj="currentDateRangeText">{text}</output>;
};

/**
 * Simulates the main input changing (e.g. the user typing). Fires onChange which
 * calls setText, exercising the input→panel sync path without needing to render the
 * full input field.
 */
const TextSetterProbe = () => {
  const { setText } = useDateRangePickerContext();
  return (
    <input aria-label="Set picker text" defaultValue="" onChange={(e) => setText(e.target.value)} />
  );
};

const TestHarness = ({
  defaultValue = '-15m',
  dateFormat,
  onChange = () => {},
  onPresetSave,
  minDate,
  maxDate,
  withPresetsBump = false,
  presetsBumpLabel = 'Today',
  presetsBumpStart = 'now/d',
}: RenderPanelProps) => {
  // Same content as the provider's default presets, so only the identity differs.
  const [presets, setPresets] = useState<DateRangePickerProps['presets']>(undefined);

  return (
    <DateRangePickerProvider
      defaultValue={defaultValue}
      dateFormat={dateFormat}
      onChange={onChange}
      onPresetSave={onPresetSave}
      presets={presets}
      minDate={minDate}
      maxDate={maxDate}
      settings={{ roundRelativeTime: false }}
      onSettingsChange={() => {}}
    >
      <DateRangePickerPanelNavigationProvider defaultPanelId="main" panelDescriptors={[]}>
        <CurrentTextProbe />
        <TextSetterProbe />
        {withPresetsBump && (
          <button
            type="button"
            data-test-subj="bumpPresetsButton"
            onClick={() =>
              setPresets([
                {
                  start: presetsBumpStart,
                  end: presetsBumpStart === 'now/d' ? 'now/d' : 'now',
                  label: presetsBumpLabel,
                },
              ])
            }
          >
            Bump presets
          </button>
        )}
        <DateRangePickerPanel id="main">
          <OpenCustomPanelButton />
        </DateRangePickerPanel>
        <DateRangePickerPanel id={CustomTimeRangePanel.PANEL_ID}>
          <div role="dialog">
            <CustomTimeRangePanel />
          </div>
        </DateRangePickerPanel>
      </DateRangePickerPanelNavigationProvider>
    </DateRangePickerProvider>
  );
};

const renderCustomTimeRangePanel = (props?: RenderPanelProps) => {
  renderWithEuiTheme(<TestHarness {...props} />);
};

const openCustomPanel = () => {
  fireEvent.click(screen.getByTestId('openCustomTimeRangePanelButton'));
};

const getFieldset = (name: string) => {
  const groups = screen.getAllByRole('group', { name });
  return groups[0];
};
const getStartFieldset = () => getFieldset('Start date');
const getEndFieldset = () => getFieldset('End date');

describe('CustomTimeRangePanel', () => {
  describe('initial state', () => {
    it('derives start/end picker state from the current time range', () => {
      renderCustomTimeRangePanel({ defaultValue: '-15m' });
      openCustomPanel();

      expect(within(getStartFieldset()).getByLabelText('Count')).toHaveValue(15);
      expect(
        within(getEndFieldset()).getByText(customTimeRangePanelTexts.nowEndHelpText)
      ).toBeInTheDocument();
    });
  });

  describe('tab switching', () => {
    it('switches from Relative to Absolute and shows a text input', () => {
      renderCustomTimeRangePanel();
      openCustomPanel();

      const startFieldset = getStartFieldset();
      fireEvent.click(within(startFieldset).getByText('Absolute'));

      expect(within(startFieldset).getByLabelText('Start date absolute date')).toBeInTheDocument();
    });

    it('switches from Relative to Now and shows side-specific help text', () => {
      renderCustomTimeRangePanel();
      openCustomPanel();

      fireEvent.click(within(getStartFieldset()).getByText('Now'));
      expect(
        within(getStartFieldset()).getByText(customTimeRangePanelTexts.nowStartHelpText)
      ).toBeInTheDocument();

      fireEvent.click(within(getEndFieldset()).getByText('Now'));
      expect(
        within(getEndFieldset()).getByText(customTimeRangePanelTexts.nowEndHelpText)
      ).toBeInTheDocument();
    });
  });

  describe('absolute text editing', () => {
    it('does not clobber the other date part when typing', () => {
      renderCustomTimeRangePanel();
      openCustomPanel();

      fireEvent.click(within(getStartFieldset()).getByText('Absolute'));
      const absInput = within(getStartFieldset()).getByLabelText('Start date absolute date');
      fireEvent.change(absInput, { target: { value: 'Jan 1 2025, 00:00' } });

      expect(
        within(getEndFieldset()).getByText(customTimeRangePanelTexts.nowEndHelpText)
      ).toBeInTheDocument();
    });
  });

  describe('relative count editing', () => {
    const getStartCount = () => within(getStartFieldset()).getByLabelText('Count');
    const getStartUnitDirection = () =>
      within(getStartFieldset()).getByLabelText(customTimeRangePanelTexts.unitDirectionAriaLabel);
    const getText = () => screen.getByTestId('currentDateRangeText').textContent;

    it('lets the count be cleared without applying it', () => {
      renderCustomTimeRangePanel({ defaultValue: '-15m' });
      openCustomPanel();
      const textBefore = getText();

      fireEvent.change(getStartCount(), { target: { value: '' } });

      expect(getStartCount()).toHaveValue(null);
      expect(getStartUnitDirection()).toHaveValue('m_past');
      expect(getText()).toBe(textBefore);
    });

    it('applies a count typed after clearing the field, keeping the direction', () => {
      renderCustomTimeRangePanel({ defaultValue: '-15m' });
      openCustomPanel();

      fireEvent.change(getStartCount(), { target: { value: '' } });
      fireEvent.change(getStartCount(), { target: { value: '30' } });

      expect(getStartCount()).toHaveValue(30);
      expect(getStartUnitDirection()).toHaveValue('m_past');
      expect(screen.getByTestId('currentDateRangeText')).toHaveTextContent('-30m to now');
    });

    it('does not apply a zero count or flip the direction', () => {
      renderCustomTimeRangePanel({ defaultValue: '-15m' });
      openCustomPanel();
      const textBefore = getText();

      fireEvent.change(getStartCount(), { target: { value: '0' } });

      expect(getStartUnitDirection()).toHaveValue('m_past');
      expect(getText()).toBe(textBefore);
    });

    it('goes back to the count it had on focus when cleared with Backspace and left', async () => {
      const user = userEvent.setup();
      renderCustomTimeRangePanel({ defaultValue: '-30m' });
      openCustomPanel();

      await user.click(getStartCount());
      await user.keyboard('{Backspace}{Backspace}');

      expect(getStartCount()).toHaveValue(null);
      expect(getText()).toBe('-30m to now');

      await user.tab();

      expect(getStartCount()).toHaveValue(30);
      expect(getText()).toBe('-30m to now');
    });

    it('does not apply a decimal count', async () => {
      const user = userEvent.setup();
      renderCustomTimeRangePanel({ defaultValue: '-30m' });
      openCustomPanel();

      await user.clear(getStartCount());
      await user.type(getStartCount(), '1.5');

      expect(getText()).toBe('-30m to now');

      await user.tab();

      expect(getStartCount()).toHaveValue(30);
    });

    it('applies the count it had on focus when submitted with an empty field', async () => {
      const user = userEvent.setup();
      const onChange = jest.fn();
      renderCustomTimeRangePanel({ defaultValue: '-30m', onChange });
      openCustomPanel();

      await user.click(getStartCount());
      await user.keyboard('{Backspace}{Backspace}');
      fireEvent.submit(screen.getByTestId('dateRangePickerCustomRangeForm'));

      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({ start: 'now-30m', end: 'now' })
      );
    });
  });

  describe('apply', () => {
    it('applies the typed absolute range as ISO bounds', () => {
      const onChange = jest.fn();
      renderCustomTimeRangePanel({ defaultValue: '2024-01-01 to 2024-02-01', onChange });
      openCustomPanel();

      fireEvent.change(within(getStartFieldset()).getByLabelText('Start date absolute date'), {
        target: { value: 'Jan 1, 2025, 00:00' },
      });
      fireEvent.change(within(getEndFieldset()).getByLabelText('End date absolute date'), {
        target: { value: 'Mar 1, 2025, 00:00' },
      });
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Apply' }));

      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({
          start: new Date(2025, 0, 1).toISOString(),
          end: new Date(2025, 2, 1).toISOString(),
        })
      );
    });

    it('keeps the time when the custom date format has none', () => {
      const onChange = jest.fn();
      const start = new Date(2026, 11, 1, 9, 0);
      const end = new Date(2026, 11, 1, 17, 30);
      renderCustomTimeRangePanel({
        defaultValue: `${start.toISOString()} to ${end.toISOString()}`,
        dateFormat: 'DD.MM.YYYY',
        onChange,
      });
      openCustomPanel();

      expect(within(getStartFieldset()).getByLabelText('Start date absolute date')).toHaveValue(
        '01.12.2026 09:00'
      );

      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Apply' }));

      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({ start: start.toISOString(), end: end.toISOString() })
      );
    });

    it('shows seconds and milliseconds in a field only when its bound has them', () => {
      const onChange = jest.fn();
      const start = new Date(2026, 11, 1);
      const end = new Date(2026, 11, 1, 23, 59, 59, 999);
      renderCustomTimeRangePanel({
        defaultValue: `${start.toISOString()} to ${end.toISOString()}`,
        dateFormat: 'MM/DD/YYYY hh:mm A',
        onChange,
      });
      openCustomPanel();

      expect(within(getStartFieldset()).getByLabelText('Start date absolute date')).toHaveValue(
        '12/01/2026 12:00 AM'
      );
      expect(within(getEndFieldset()).getByLabelText('End date absolute date')).toHaveValue(
        '12/01/2026 11:59:59.999 PM'
      );

      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Apply' }));

      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({ start: start.toISOString(), end: end.toISOString() })
      );
    });

    it('starts a bound switched to Absolute in the custom format as written', () => {
      renderCustomTimeRangePanel({ defaultValue: '-15m', dateFormat: 'MM/DD/YYYY hh:mm A' });
      openCustomPanel();

      fireEvent.click(within(getStartFieldset()).getByText('Absolute'));

      const startField = within(getStartFieldset()).getByLabelText<HTMLInputElement>(
        'Start date absolute date'
      );
      expect(startField.value).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2} [AP]M$/);
    });

    it('keeps Apply as the only submit button, so Enter in a field applies the range', () => {
      renderCustomTimeRangePanel({ defaultValue: '-15m' });
      openCustomPanel();

      const form = screen.getByTestId<HTMLFormElement>('dateRangePickerCustomRangeForm');
      const submitButtons = Array.from(form.elements).filter(
        (element) => element instanceof HTMLButtonElement && element.type === 'submit'
      );

      expect(submitButtons).toEqual([screen.getByTestId('dateRangePickerCustomRangeApplyButton')]);
    });
  });

  describe('validation', () => {
    it('shows end-before-start error and disables Apply when end < start', () => {
      renderCustomTimeRangePanel({ defaultValue: '2025-06-01 to 2025-01-01' });
      openCustomPanel();

      const dialog = screen.getByRole('dialog');
      expect(
        within(dialog).getByText(customTimeRangePanelTexts.endBeforeStartError)
      ).toBeInTheDocument();

      const applyButton = within(dialog).getByRole('button', { name: 'Apply' });
      expect(applyButton).toBeDisabled();
    });

    it('explains a start before minDate and disables Apply', () => {
      renderCustomTimeRangePanel({ defaultValue: '-15d', minDate: 'now-7d' });
      openCustomPanel();

      expect(
        within(getStartFieldset()).getByText(/^Start date must be on or after /)
      ).toBeInTheDocument();
      expect(screen.queryByText(/^End date must be/)).not.toBeInTheDocument();
      expect(screen.getByTestId('dateRangePickerCustomRangeApplyButton')).toBeDisabled();
    });

    it('explains an end after maxDate', () => {
      renderCustomTimeRangePanel({ defaultValue: '-15m to now+1d', maxDate: 'now+1h' });
      openCustomPanel();

      expect(
        within(getEndFieldset()).getByText(/^End date must be on or before /)
      ).toBeInTheDocument();
      expect(screen.queryByText(/^Start date must be/)).not.toBeInTheDocument();
    });

    it('explains both bounds when both cross a limit', () => {
      renderCustomTimeRangePanel({
        defaultValue: '-15d to now+1d',
        minDate: 'now-7d',
        maxDate: 'now+1h',
      });
      openCustomPanel();

      expect(
        within(getStartFieldset()).getByText(/^Start date must be on or after /)
      ).toBeInTheDocument();
      expect(
        within(getEndFieldset()).getByText(/^End date must be on or before /)
      ).toBeInTheDocument();
    });
  });

  describe('shorthand display', () => {
    it('shows a shorthand value for a valid relative range', () => {
      renderCustomTimeRangePanel({ defaultValue: '-15m' });
      openCustomPanel();

      const shorthandInput = screen.getByLabelText('Shorthand');
      expect(shorthandInput).toHaveValue('-15m');
    });

    it('shows "(not available)" when the range is invalid', () => {
      renderCustomTimeRangePanel({ defaultValue: '2025-06-01 to 2025-01-01' });
      openCustomPanel();

      const shorthandInput = screen.getByLabelText('Shorthand');
      expect(shorthandInput).toHaveValue(customTimeRangePanelTexts.notAvailable);
    });

    it('keeps the shorthand when the range is only out of the allowed range', () => {
      renderCustomTimeRangePanel({ defaultValue: '-15d', minDate: 'now-7d' });
      openCustomPanel();

      expect(screen.getByLabelText('Shorthand')).toHaveValue('-15d');
      expect(screen.getByTestId('dateRangePickerCopyShorthandButton')).toBeEnabled();
    });
  });

  describe('input text sync', () => {
    it('strips the "now" prefix from relative dates when the panel drives the input', () => {
      // Start with the full date-math form to confirm it gets normalised to shorthand.
      renderCustomTimeRangePanel({ defaultValue: 'now-30m to now' });
      openCustomPanel();

      // Trigger a panel-driven change so Effect B fires and calls setText.
      fireEvent.change(within(getStartFieldset()).getByLabelText('Count'), {
        target: { value: '15' },
      });

      expect(screen.getByTestId('currentDateRangeText')).toHaveTextContent('-15m to now');
    });

    it('emits the literal "now" in the input for the Now type', () => {
      // Default: start=RELATIVE 15m, end=NOW. Switching start to Now produces "now - now".
      renderCustomTimeRangePanel({ defaultValue: '-15m' });
      openCustomPanel();

      fireEvent.click(within(getStartFieldset()).getByText('Now'));

      expect(screen.getByTestId('currentDateRangeText')).toHaveTextContent('now to now');
    });

    it('updates the panel UI when the input text changes to a valid range', () => {
      renderCustomTimeRangePanel({ defaultValue: '-15m' });
      openCustomPanel();

      fireEvent.change(screen.getByLabelText('Set picker text'), {
        target: { value: 'now-30m - now' },
      });

      expect(within(getStartFieldset()).getByLabelText('Count')).toHaveValue(30);
      expect(
        within(getEndFieldset()).getByText(customTimeRangePanelTexts.nowEndHelpText)
      ).toBeInTheDocument();
    });

    it('does not reset the panel when the input becomes partial or unparseable', () => {
      // '2025-01-01 to now' → start=ABSOLUTE "Jan 1, 2025, 00:00:00", end=NOW.
      renderCustomTimeRangePanel({ defaultValue: '2025-01-01 to now' });
      openCustomPanel();

      const startAbsInput = within(getStartFieldset()).getByLabelText('Start date absolute date');
      expect(startAbsInput).toHaveValue('Jan 1, 2025, 00:00:00');

      // Simulate the user clearing/partially typing in the main input.
      fireEvent.change(screen.getByLabelText('Set picker text'), {
        target: { value: '2025-01-01 to' },
      });

      // Panel state must not have been clobbered by a fallback timestamp.
      expect(startAbsInput).toHaveValue('Jan 1, 2025, 00:00:00');
      expect(
        within(getEndFieldset()).getByText(customTimeRangePanelTexts.nowEndHelpText)
      ).toBeInTheDocument();
    });

    it('keeps a just-switched tab when the context recomputes without an external change', () => {
      // '2025-01-01 to now' → start=ABSOLUTE, end=NOW.
      renderCustomTimeRangePanel({ defaultValue: '2025-01-01 to now', withPresetsBump: true });
      openCustomPanel();

      // Both clicks land in one React batch, so the context recomputes `timeRange`
      // in the very commit that switches the End tab — what an async presets source
      // (`useDateRangePickerPresets`) does when it emits while the user is editing.
      const absoluteTab = within(getEndFieldset()).getByText('Absolute');
      const bumpPresets = screen.getByTestId('bumpPresetsButton');
      act(() => {
        absoluteTab.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        bumpPresets.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });

      // That recompute still carries the pre-switch `end: 'now'`, so re-deriving
      // from it would snap End back to Now and unmount the field mid-edit.
      expect(within(getEndFieldset()).getByLabelText('End date absolute date')).toBeInTheDocument();
    });

    it('adopts the bounds when the same text starts resolving to a preset', () => {
      // 'Incident' is unparseable until the async presets source delivers a preset with that label.
      renderCustomTimeRangePanel({
        defaultValue: 'Incident',
        withPresetsBump: true,
        presetsBumpLabel: 'Incident',
        presetsBumpStart: 'now-1h',
      });
      openCustomPanel();

      act(() => {
        screen
          .getByTestId('bumpPresetsButton')
          .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });

      expect(within(getStartFieldset()).getByLabelText('Count')).toHaveValue(1);
    });
  });

  describe('save as preset', () => {
    it('does not show the checkbox when onPresetSave is not provided', () => {
      renderCustomTimeRangePanel();
      openCustomPanel();

      expect(screen.queryByLabelText('Save as preset')).not.toBeInTheDocument();
    });

    it('calls onPresetSave with the correct bounds and label when Apply is clicked', () => {
      const onPresetSave = jest.fn();
      renderCustomTimeRangePanel({ onPresetSave });
      openCustomPanel();

      const dialog = screen.getByRole('dialog');
      fireEvent.click(within(dialog).getByLabelText('Save as preset'));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

      expect(onPresetSave).toHaveBeenCalledWith({
        start: 'now-15m',
        end: 'now',
        label: '-15m to now',
      });
    });

    it('saves absolute bounds as ISO, so they read back in any date format', () => {
      const onPresetSave = jest.fn();
      const start = new Date(2026, 11, 1, 9, 0);
      const end = new Date(2026, 11, 2, 17, 30);
      renderCustomTimeRangePanel({
        defaultValue: `${start.toISOString()} to ${end.toISOString()}`,
        dateFormat: 'DD.MM.YYYY HH:mm',
        onPresetSave,
      });
      openCustomPanel();

      const dialog = screen.getByRole('dialog');
      fireEvent.click(within(dialog).getByLabelText('Save as preset'));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

      expect(onPresetSave).toHaveBeenCalledWith({
        start: start.toISOString(),
        end: end.toISOString(),
        label: '01.12.2026 09:00 to 02.12.2026 17:30',
      });
    });
  });

  describe('go back', () => {
    it('restores original input text when going back without applying', () => {
      renderCustomTimeRangePanel({ defaultValue: '-15m' });
      openCustomPanel();

      const countInput = within(getStartFieldset()).getByLabelText('Count');
      fireEvent.change(countInput, { target: { value: '30' } });

      const dialog = screen.getByRole('dialog');
      fireEvent.click(within(dialog).getByText('Custom range'));

      expect(screen.getByTestId('currentDateRangeText')).toHaveTextContent('-15m');
    });
  });
});

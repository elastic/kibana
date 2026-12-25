/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useMemo, useState, type ComponentType } from 'react';

import type { SerializedStyles } from '@emotion/react';
import type { IconType } from '@elastic/eui';

import type {
  DateString,
  TimeRangeBounds,
  TimeRangeBoundsOption,
  TimeRangeInvalidReason,
  CalendarOptions,
  DateRangePickerSettings,
  AutoRefreshSettings,
} from './types';
import type { TimeWindowButtonsConfig } from './date_range_picker_time_window_buttons';
import { DateRangePickerProvider } from './date_range_picker_context';
import { DateRangePickerLayout } from './date_range_picker_layout';
import { DateRangePickerDialog } from './date_range_picker_dialog';
import {
  DateRangePickerPanelNavigationProvider,
  DateRangePickerPanel,
  type DateRangePickerPanelDescriptor,
} from './date_range_picker_panel_navigation';
import { MainPanel, type PresetsRecentTabId } from './panels/main_panel';
import { CalendarPanel } from './panels/calendar_panel';
import { CustomTimeRangePanel } from './panels/custom_time_range_panel';
import { DocumentationPanel } from './panels/documentation_panel';
import { SettingsPanel } from './panels/settings_panel';
import { AutoRefreshPanel } from './panels/auto_refresh_panel';
import { ExamplePanel, ExampleNestedPanel } from './panels/example_panel';

const DEFAULT_PANEL_ID = 'main' as const;

/**
 * Panels the dialog reopens on when it was closed on them. Any other panel reopens on the
 * main panel. Consumer panels can't opt in yet: add a flag to `DateRangePickerPanelConfig`
 * when one needs to.
 */
const REOPENABLE_PANEL_IDS: readonly string[] = [
  CalendarPanel.PANEL_ID,
  CustomTimeRangePanel.PANEL_ID,
];

export type { TimeWindowButtonsConfig } from './date_range_picker_time_window_buttons';

/** Configuration for a consumer-provided panel inside the date range picker dialog. */
export interface DateRangePickerPanelConfig {
  /** Unique panel identifier, used for navigation */
  id: string;
  /** Title shown in panel header and navigation button */
  title: string;
  /** Icon type passed to `EuiIcon` for the panel navigation item */
  icon?: IconType;
  /**
   * Panel component to render. Must be a component reference (not an element).
   * Rendered inside the provider tree so it can use
   * `useDateRangePickerContext()` and `useDateRangePickerPanelNavigation()`.
   */
  component: ComponentType;
}

export interface DateRangePickerProps {
  /** Test subject selector added to the outermost container element. */
  'data-test-subj'?: string;
  /** Emotion CSS styles added to the outermost container element. */
  css?: SerializedStyles | SerializedStyles[];
  /** Passed to the main container. */
  className?: string;
  /**
   * Shows a loading spinner inside the form control.
   * @default false
   */
  isLoading?: boolean;
  /**
   * Text representation of the time range (controlled).
   * When provided, the component is controlled and `value` is the external source of truth.
   */
  value?: string;
  /** Initial text representation of the time range (uncontrolled, ignored when `value` is provided). */
  defaultValue?: string;
  /** Callback for when the time changes */
  onChange: (props: DateRangePickerOnChangeProps) => void;
  /**
   * Additional moment format strings accepted when parsing absolute dates the
   * user types. Does not affect display, see `dateFormat`.
   */
  inputDateFormats?: string[];
  /**
   * Moment format used for absolute dates instead of the picker's own, e.g. a
   * customized Kibana `dateFormat` setting. The button, list labels and the
   * Custom range Absolute field show it as written. The main input and the
   * tooltip add the time, seconds or milliseconds it lacks, so re-applying a
   * range doesn't shorten it. Dates typed in it also parse.
   *
   * While it is used, `settings.timePrecision` has no effect and can't be
   * changed in the Settings panel. Ignored when a date written with it can't be
   * read back exactly, e.g. a format without a year.
   */
  dateFormat?: string;
  /**
   * Locale used to recognise and generate named ranges, natural-language
   * durations/instants, and delimiters. English is always recognised
   * alongside the active locale.
   * @default `i18n.getLocale()`
   */
  locale?: string;
  /** Show invalid state */
  isInvalid?: boolean;
  /**
   * Disables the control and time window buttons.
   * @default false
   */
  disabled?: boolean;
  /**
   * Tooltip shown on the control and time window buttons while `disabled` is true.
   */
  disabledTooltip?: React.ReactNode;
  /**
   * Shows the current value but prevents changing it: the control and time
   * window buttons can't be interacted with, but (unlike `disabled`) the
   * control isn't visually dimmed. The auto-refresh play/pause button is
   * unaffected.
   * @default false
   */
  readOnly?: boolean;
  /**
   * Called when the editing input text changes.
   * @beta
   */
  onInputChange?: (value: string) => void;
  /**
   * Horizontal sizing behavior.
   * - `'auto'` — shrinks to fit content (inline-flex).
   * - `'restricted'` — sets the width of the control to a fixed value.
   * - `'full'` — stretches to 100% of the parent (flex).
   * @default 'auto'
   */
  width?: 'restricted' | 'auto' | 'full';
  /**
   * Reduce input height and padding
   * @default true
   */
  compressed?: boolean;
  /**
   * When true, hides the text label and shows only the duration badge.
   * The badge is hidden for relative-to-now ranges (e.g. "Last 15 minutes")
   * when not collapsed, since the label already conveys the duration.
   * @default false
   */
  collapsed?: boolean;
  /**
   * Show time window buttons (previous, zoom out, zoom in, next) beside the control.
   * Pass `true` for defaults, or a config object for fine-grained control.
   * @default false
   */
  showTimeWindowButtons?: boolean | TimeWindowButtonsConfig;
  /**
   * Additional panels rendered inside the dialog popover.
   * Each panel is navigatable via `useDateRangePickerPanelNavigation().navigateTo(id)`.
   */
  panels?: DateRangePickerPanelConfig[];
  /**
   * Predefined time range options shown in the Presets section.
   */
  presets?: TimeRangeBoundsOption[];
  /**
   * Recently used time ranges shown in the Recent section.
   * @default []
   */
  recent?: TimeRangeBoundsOption[];
  /** Called when the user wants to save the current input time range as a preset. */
  onPresetSave?: (option: TimeRangeBoundsOption) => void;
  /** Called when the user wants to delete a saved preset. */
  onPresetDelete?: (option: TimeRangeBoundsOption) => void;
  /**
   * Earliest instant the user can select, as datemath (e.g. `now-30d`) or an ISO date.
   * Datemath resolves again whenever the range does, so a relative limit never goes stale.
   *
   * A range that starts earlier is invalid (`invalidReason: 'beforeMinDate'`). Earlier
   * calendar days, presets, recent ranges and time window steps are disabled. A bound
   * that crosses the limit only because it is rounded (`now-3d/h`), or a calendar day
   * that starts before it, snaps to the limit instead.
   */
  minDate?: DateString;
  /**
   * Latest instant the user can select, as datemath (e.g. `now`) or an ISO date.
   * Datemath rounds up, like a range end, so `now/d` allows the whole of today.
   *
   * A range that ends later is invalid (`invalidReason: 'afterMaxDate'`). Later calendar
   * days, presets, recent ranges and time window steps are disabled. A bound that crosses
   * the limit only because it is rounded (the `now/d` end of "Today" with `maxDate="now"`),
   * or a calendar day that ends after it, snaps to the limit instead.
   */
  maxDate?: DateString;
  /** Calendar-specific options (e.g. first day of week). */
  calendarOptions?: CalendarOptions;
  /** Current picker display settings (e.g. rounding, time precision). */
  settings: DateRangePickerSettings;
  /** Called when the user changes a setting in the settings panel. */
  onSettingsChange: (settings: DateRangePickerSettings) => void;
  /**
   * A valid time zone name from the IANA database, e.g. "America/Los_Angeles".
   * Calendar selections use this time zone to determine day boundaries.
   * Use `Browser` or omit the prop to use the browser's time zone.
   *
   * Range text is formatted separately using Moment's global default time zone.
   * Consumers must configure Moment and this prop with the same time zone. Kibana
   * keeps them synchronized using the `dateFormat:tz` advanced setting.
   *
   * @link https://en.wikipedia.org/wiki/List_of_tz_database_time_zones
   */
  timeZone?: string;
  /**
   * Fires at the end of each auto-refresh interval while `autoRefresh` is enabled and unpaused.
   * The auto-refresh UI is shown only when both this and `autoRefresh` are set.
   */
  onRefresh?: () => void;
  /** Current auto-refresh state. The auto-refresh UI is shown only when both this and `onRefresh` are set. */
  autoRefresh?: AutoRefreshSettings;
  /**
   * Called when the user changes the auto-refresh state, e.g. enables it or pauses the timer.
   * Without it, the auto-refresh controls show the state but can't be changed.
   */
  onAutoRefreshChange?: (autoRefresh: AutoRefreshSettings) => void;
  /**
   * Lowest refresh interval the user can set, in milliseconds. Lower values typed into the
   * interval field are raised to it.
   * @default 0
   */
  autoRefreshMinIntervalMs?: number;
  /**
   * Increment this value whenever an external timer (e.g. the Kibana timefilter) triggers a
   * refresh, so the visual countdown resets to stay in sync with actual query cadence and
   * relative bounds (e.g. `now-15m`) are re-resolved against the current time.
   * `undefined` on first render is ignored.
   */
  refreshEpoch?: number;
  /**
   * Increment this value whenever the host refreshed its data without changing `value`
   * (e.g. a manual "Refresh"), so relative bounds (e.g. `now-15m`) are re-resolved against the
   * current time and the displayed absolute dates advance with the data. Unlike `refreshEpoch`,
   * this does not reset the auto-refresh countdown. `undefined` on first render is ignored.
   */
  resolveEpoch?: number;
  /**
   * Epoch milliseconds that relative bounds (e.g. `now-15m`) resolve against instead of the
   * current time, e.g. the time the displayed data was loaded when it is shown from a cache.
   * @beta
   */
  displayNow?: number;
  /**
   * Prepends the Kibana server `basePath` to an internal URL path.
   * Typically provided as `core.http.basePath.prepend`.
   * When omitted, paths are used as-is.
   */
  prependBasePath?: (path: string) => string;
  /**
   * Whether the current user can access the Advanced Settings management page.
   * When `false`, links to Advanced Settings are hidden in the settings panel.
   * Typically derived from `capabilities.advancedSettings.save`.
   * @default false
   */
  canAccessAdvancedSettings?: boolean;
}

export interface DateRangePickerOnChangeProps extends TimeRangeBounds {
  /** Start as Date object */
  startDate: Date | null;
  /** End as Date object */
  endDate: Date | null;
  /** Text representation of the time range */
  value: string;
  /** Whether the time range is invalid */
  isInvalid: boolean;
  /** Why the time range is invalid. Set only when `isInvalid` is true. */
  invalidReason?: TimeRangeInvalidReason;
}

/**
 * A date range picker component that accepts natural language and date math input.
 */
export function DateRangePicker({
  panels = [],
  className,
  'data-test-subj': dataTestSubj,
  css: cssStyles,
  ...props
}: DateRangePickerProps) {
  const panelDescriptors: DateRangePickerPanelDescriptor[] = useMemo(
    () => panels.map(({ id, title, icon }) => ({ id, title, icon })),
    [panels]
  );
  // Kept here because the dialog content unmounts when the dialog closes.
  const [reopenPanelId, setReopenPanelId] = useState<string>(DEFAULT_PANEL_ID);
  const [presetsRecentTabId, setPresetsRecentTabId] = useState<PresetsRecentTabId>('presets');

  const onActivePanelChange = useCallback((panelId: string) => {
    setReopenPanelId(REOPENABLE_PANEL_IDS.includes(panelId) ? panelId : DEFAULT_PANEL_ID);
  }, []);

  return (
    <DateRangePickerProvider {...props}>
      <DateRangePickerLayout className={className} data-test-subj={dataTestSubj} css={cssStyles}>
        <DateRangePickerDialog>
          <DateRangePickerPanelNavigationProvider
            defaultPanelId={DEFAULT_PANEL_ID}
            initialPanelId={reopenPanelId}
            onActivePanelChange={onActivePanelChange}
            panelDescriptors={panelDescriptors}
          >
            <DateRangePickerPanel id="main">
              <MainPanel
                selectedTabId={presetsRecentTabId}
                onSelectedTabChange={setPresetsRecentTabId}
              />
            </DateRangePickerPanel>
            <DateRangePickerPanel id={CalendarPanel.PANEL_ID}>
              <CalendarPanel />
            </DateRangePickerPanel>
            <DateRangePickerPanel id={CustomTimeRangePanel.PANEL_ID}>
              <CustomTimeRangePanel />
            </DateRangePickerPanel>
            <DateRangePickerPanel id={DocumentationPanel.PANEL_ID}>
              <DocumentationPanel />
            </DateRangePickerPanel>
            <DateRangePickerPanel id={SettingsPanel.PANEL_ID}>
              <SettingsPanel />
            </DateRangePickerPanel>
            <DateRangePickerPanel id={AutoRefreshPanel.PANEL_ID}>
              <AutoRefreshPanel />
            </DateRangePickerPanel>
            {panels.map(({ id, component: Component }) => (
              <DateRangePickerPanel key={id} id={id}>
                <Component />
              </DateRangePickerPanel>
            ))}
            {/* TODO Example panels, can be removed after initial development finishes */}
            <DateRangePickerPanel id={ExamplePanel.PANEL_ID}>
              <ExamplePanel />
            </DateRangePickerPanel>
            <DateRangePickerPanel id={ExampleNestedPanel.PANEL_ID}>
              <ExampleNestedPanel />
            </DateRangePickerPanel>
          </DateRangePickerPanelNavigationProvider>
        </DateRangePickerDialog>
      </DateRangePickerLayout>
    </DateRangePickerProvider>
  );
}

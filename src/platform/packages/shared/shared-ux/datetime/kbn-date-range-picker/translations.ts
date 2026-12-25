/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';

import type { AutoRefreshIntervalUnit } from './types';

export const timeWindowButtonsTexts = {
  legend: i18n.translate('sharedUXPackages.dateRangePicker.timeWindowButtons.legend', {
    defaultMessage: 'Time window actions',
  }),

  previousLabel: i18n.translate(
    'sharedUXPackages.dateRangePicker.timeWindowButtons.previousLabel',
    { defaultMessage: 'Previous' }
  ),
  previousTooltip: (duration: string) =>
    i18n.translate('sharedUXPackages.dateRangePicker.timeWindowButtons.previousTooltip', {
      defaultMessage: 'Previous {duration}',
      values: { duration },
    }),
  cannotShiftInvalid: i18n.translate(
    'sharedUXPackages.dateRangePicker.timeWindowButtons.cannotShiftInvalid',
    { defaultMessage: 'Cannot shift invalid time window' }
  ),
  previousOutOfRange: i18n.translate(
    'sharedUXPackages.dateRangePicker.timeWindowButtons.previousOutOfRange',
    { defaultMessage: 'The previous time window is outside the allowed time range' }
  ),

  nextLabel: i18n.translate('sharedUXPackages.dateRangePicker.timeWindowButtons.nextLabel', {
    defaultMessage: 'Next',
  }),
  nextTooltip: (duration: string) =>
    i18n.translate('sharedUXPackages.dateRangePicker.timeWindowButtons.nextTooltip', {
      defaultMessage: 'Next {duration}',
      values: { duration },
    }),
  nextOutOfRange: i18n.translate(
    'sharedUXPackages.dateRangePicker.timeWindowButtons.nextOutOfRange',
    { defaultMessage: 'The next time window is outside the allowed time range' }
  ),

  zoomOutLabel: i18n.translate('sharedUXPackages.dateRangePicker.timeWindowButtons.zoomOutLabel', {
    defaultMessage: 'Zoom out',
  }),
  zoomOutTooltip: i18n.translate(
    'sharedUXPackages.dateRangePicker.timeWindowButtons.zoomOutTooltip',
    { defaultMessage: 'Zoom out' }
  ),
  cannotZoomOutInvalid: i18n.translate(
    'sharedUXPackages.dateRangePicker.timeWindowButtons.cannotZoomOutInvalid',
    { defaultMessage: 'Cannot zoom out invalid time window' }
  ),
  zoomOutOutOfRange: i18n.translate(
    'sharedUXPackages.dateRangePicker.timeWindowButtons.zoomOutOutOfRange',
    { defaultMessage: 'Zooming out would go outside the allowed time range' }
  ),

  zoomInLabel: i18n.translate('sharedUXPackages.dateRangePicker.timeWindowButtons.zoomInLabel', {
    defaultMessage: 'Zoom in',
  }),
  zoomInTooltip: i18n.translate(
    'sharedUXPackages.dateRangePicker.timeWindowButtons.zoomInTooltip',
    { defaultMessage: 'Zoom in' }
  ),
  cannotZoomInInvalid: i18n.translate(
    'sharedUXPackages.dateRangePicker.timeWindowButtons.cannotZoomInInvalid',
    { defaultMessage: 'Cannot zoom in invalid time window' }
  ),
  cannotZoomInFurther: i18n.translate(
    'sharedUXPackages.dateRangePicker.timeWindowButtons.cannotZoomInFurther',
    { defaultMessage: 'Cannot zoom in any further' }
  ),
  zoomInOutOfRange: i18n.translate(
    'sharedUXPackages.dateRangePicker.timeWindowButtons.zoomInOutOfRange',
    { defaultMessage: 'The zoomed-in time window is outside the allowed time range' }
  ),
};

export const inputControlTexts = {
  hintTextPrefix: i18n.translate('sharedUXPackages.dateRangePicker.inputControl.hintTextPrefix', {
    defaultMessage: 'Type',
  }),
  roundedSuffix: i18n.translate('sharedUXPackages.dateRangePicker.inputControl.roundedSuffix', {
    defaultMessage: '(rounded)',
  }),
};

export const dialogTexts = {
  ariaLabel: i18n.translate('sharedUXPackages.dateRangePicker.dialog.ariaLabel', {
    defaultMessage: 'Date range picker dialog',
  }),
};

export const calendarTexts = {
  todayButton: i18n.translate('sharedUXPackages.dateRangePicker.calendar.todayButton', {
    defaultMessage: 'Today',
  }),
  scrollerAriaLabel: i18n.translate('sharedUXPackages.dateRangePicker.calendar.scrollerAriaLabel', {
    defaultMessage:
      'Calendar, use arrow keys to navigate days. Press Page Up/Down to navigate months.',
  }),
};

export const calendarPanelTexts = {
  saveAsPreset: i18n.translate('sharedUXPackages.dateRangePicker.calendarPanel.saveAsPreset', {
    defaultMessage: 'Save as preset',
  }),
  applyButton: i18n.translate('sharedUXPackages.dateRangePicker.calendarPanel.applyButton', {
    defaultMessage: 'Apply',
  }),
};

export const documentationPanelTexts = {
  heading: i18n.translate('sharedUXPackages.dateRangePicker.documentationPanel.heading', {
    defaultMessage: 'Shorthand syntax',
  }),
  intro: i18n.translate('sharedUXPackages.dateRangePicker.documentationPanel.intro', {
    defaultMessage:
      'Type `to` to split start and end dates, otherwise the input will consider it relative to now.',
  }),
  absoluteHeading: i18n.translate(
    'sharedUXPackages.dateRangePicker.documentationPanel.absoluteHeading',
    { defaultMessage: 'Absolute time formats' }
  ),
  absoluteBody: i18n.translate('sharedUXPackages.dateRangePicker.documentationPanel.absoluteBody', {
    defaultMessage:
      'Use formats like `Dec 1, 2025, 00:00` (default), `2025-12-01` (ISO 8601), `Fri, 1 Dec 2025 00:00:00 GMT` (RFC 2822), or `1760665383890` (unix timestamp).',
  }),
  relativeHeading: i18n.translate(
    'sharedUXPackages.dateRangePicker.documentationPanel.relativeHeading',
    { defaultMessage: 'Relative time' }
  ),
  relativeBody: i18n.translate('sharedUXPackages.dateRangePicker.documentationPanel.relativeBody', {
    defaultMessage:
      'Type `-5m`, `past 5 min`, `last 5 minutes` or any combination with words `last`, `next`, `ago`, `from now` etc.',
  }),
  combinationsHeading: i18n.translate(
    'sharedUXPackages.dateRangePicker.documentationPanel.combinationsHeading',
    { defaultMessage: 'Custom combinations' }
  ),
  combinationsBody: i18n.translate(
    'sharedUXPackages.dateRangePicker.documentationPanel.combinationsBody',
    {
      defaultMessage:
        'Custom ranges are combinations of the aforementioned formats, e.g. `now to Fri, 1 Dec 2025 00:00:00 GMT` or `-12d to now`.',
    }
  ),
  detailedDocumentationLink: i18n.translate(
    'sharedUXPackages.dateRangePicker.documentationPanel.detailedDocumentationLink',
    { defaultMessage: 'Detailed documentation' }
  ),
};

export const customTimeRangePanelTexts = {
  heading: i18n.translate('sharedUXPackages.dateRangePicker.customTimeRangePanel.heading', {
    defaultMessage: 'Custom range',
  }),
  startDateLabel: i18n.translate(
    'sharedUXPackages.dateRangePicker.customTimeRangePanel.startDateLabel',
    { defaultMessage: 'Start date' }
  ),
  endDateLabel: i18n.translate(
    'sharedUXPackages.dateRangePicker.customTimeRangePanel.endDateLabel',
    { defaultMessage: 'End date' }
  ),
  relativeTab: i18n.translate('sharedUXPackages.dateRangePicker.customTimeRangePanel.relativeTab', {
    defaultMessage: 'Relative',
  }),
  absoluteTab: i18n.translate('sharedUXPackages.dateRangePicker.customTimeRangePanel.absoluteTab', {
    defaultMessage: 'Absolute',
  }),
  nowTab: i18n.translate('sharedUXPackages.dateRangePicker.customTimeRangePanel.nowTab', {
    defaultMessage: 'Now',
  }),
  countAriaLabel: i18n.translate(
    'sharedUXPackages.dateRangePicker.customTimeRangePanel.countAriaLabel',
    { defaultMessage: 'Count' }
  ),
  unitDirectionAriaLabel: i18n.translate(
    'sharedUXPackages.dateRangePicker.customTimeRangePanel.unitDirectionAriaLabel',
    { defaultMessage: 'Unit and direction' }
  ),
  absoluteDateAriaLabel: (label: string) =>
    i18n.translate('sharedUXPackages.dateRangePicker.customTimeRangePanel.absoluteDateAriaLabel', {
      defaultMessage: '{label} absolute date',
      values: { label },
    }),
  nowStartHelpText: i18n.translate(
    'sharedUXPackages.dateRangePicker.customTimeRangePanel.nowStartHelpText',
    { defaultMessage: 'Start time will be set to the time of the refresh.' }
  ),
  nowEndHelpText: i18n.translate(
    'sharedUXPackages.dateRangePicker.customTimeRangePanel.nowEndHelpText',
    { defaultMessage: 'End time will be set to the time of the refresh.' }
  ),
  shorthandLabel: i18n.translate(
    'sharedUXPackages.dateRangePicker.customTimeRangePanel.shorthandLabel',
    { defaultMessage: 'Shorthand' }
  ),
  shorthandHelpText: i18n.translate(
    'sharedUXPackages.dateRangePicker.customTimeRangePanel.shorthandHelpText',
    {
      defaultMessage: 'You can type this directly in the time picker to get the same time range',
    }
  ),
  shorthandSyntaxLink: i18n.translate(
    'sharedUXPackages.dateRangePicker.customTimeRangePanel.shorthandSyntaxLink',
    { defaultMessage: 'Shorthand syntax' }
  ),
  shorthandCopied: i18n.translate(
    'sharedUXPackages.dateRangePicker.customTimeRangePanel.shorthandCopied',
    { defaultMessage: 'Shorthand copied' }
  ),
  copyShorthandTooltip: i18n.translate(
    'sharedUXPackages.dateRangePicker.customTimeRangePanel.copyShorthandTooltip',
    { defaultMessage: 'Copy shorthand to clipboard' }
  ),
  applyButton: i18n.translate('sharedUXPackages.dateRangePicker.customTimeRangePanel.applyButton', {
    defaultMessage: 'Apply',
  }),
  saveAsPresetCheckbox: i18n.translate(
    'sharedUXPackages.dateRangePicker.customTimeRangePanel.saveAsPresetCheckbox',
    { defaultMessage: 'Save as preset' }
  ),
  endBeforeStartError: i18n.translate(
    'sharedUXPackages.dateRangePicker.customTimeRangePanel.endBeforeStartError',
    { defaultMessage: 'End date must be later than start date' }
  ),
  beforeMinDateError: (date: string) =>
    i18n.translate('sharedUXPackages.dateRangePicker.customTimeRangePanel.beforeMinDateError', {
      defaultMessage: 'Start date must be on or after {date}',
      values: { date },
    }),
  afterMaxDateError: (date: string) =>
    i18n.translate('sharedUXPackages.dateRangePicker.customTimeRangePanel.afterMaxDateError', {
      defaultMessage: 'End date must be on or before {date}',
      values: { date },
    }),
  notAvailable: i18n.translate(
    'sharedUXPackages.dateRangePicker.customTimeRangePanel.notAvailable',
    { defaultMessage: '(not available)' }
  ),
  unitPastSuffix: (unit: string) =>
    i18n.translate('sharedUXPackages.dateRangePicker.customTimeRangePanel.unitPastSuffix', {
      defaultMessage: '{unit}s ago',
      values: { unit },
    }),
  unitFutureSuffix: (unit: string) =>
    i18n.translate('sharedUXPackages.dateRangePicker.customTimeRangePanel.unitFutureSuffix', {
      defaultMessage: '{unit}s from now',
      values: { unit },
    }),
};

export const settingsPanelTexts = {
  heading: i18n.translate('sharedUXPackages.dateRangePicker.settingsPanel.heading', {
    defaultMessage: 'Settings',
  }),
  roundRelativeTimeLabel: i18n.translate(
    'sharedUXPackages.dateRangePicker.settingsPanel.roundRelativeTimeLabel',
    { defaultMessage: 'Round relative time ranges' }
  ),
  timePrecisionLabel: i18n.translate(
    'sharedUXPackages.dateRangePicker.settingsPanel.timePrecisionLabel',
    { defaultMessage: 'Time precision' }
  ),
  timePrecisionSeconds: i18n.translate(
    'sharedUXPackages.dateRangePicker.settingsPanel.timePrecisionSeconds',
    { defaultMessage: 'Seconds' }
  ),
  timePrecisionMilliseconds: i18n.translate(
    'sharedUXPackages.dateRangePicker.settingsPanel.timePrecisionMilliseconds',
    { defaultMessage: 'Milliseconds' }
  ),
  timePrecisionMinutes: i18n.translate(
    'sharedUXPackages.dateRangePicker.settingsPanel.timePrecisionNone',
    { defaultMessage: 'Minutes' }
  ),
  timeZoneHeading: i18n.translate(
    'sharedUXPackages.dateRangePicker.settingsPanel.timeZoneHeading',
    { defaultMessage: 'Time zone' }
  ),
  timeFormatDescription: (timeZoneLabel: string) =>
    i18n.translate('sharedUXPackages.dateRangePicker.settingsPanel.timeFormatDescription', {
      defaultMessage:
        'Time zone is set to {timeZoneLabel} by your administrator. This applies to all users in this space.',
      values: { timeZoneLabel },
    }),
  timeZoneUnsetBrowserDescription: (timeZoneLabel: string) =>
    i18n.translate(
      'sharedUXPackages.dateRangePicker.settingsPanel.timeZoneUnsetBrowserDescription',
      {
        defaultMessage: "Time zone is unset. Your browser's default is {timeZoneLabel}.",
        values: { timeZoneLabel },
      }
    ),
  timeZoneUnsetDescription: i18n.translate(
    'sharedUXPackages.dateRangePicker.settingsPanel.timeZoneUnsetDescription',
    { defaultMessage: "Time zone is unset. Your browser's default is used." }
  ),
  timeZoneBrowserLocale: (abbreviation: string) =>
    i18n.translate('sharedUXPackages.dateRangePicker.settingsPanel.timeZoneBrowserLocale', {
      defaultMessage: "your browser's locale ({abbreviation})",
      values: { abbreviation },
    }),
  relativeTimeRangeHeading: i18n.translate(
    'sharedUXPackages.dateRangePicker.settingsPanel.relativeTimeRangeHeading',
    { defaultMessage: 'Relative time range' }
  ),
  absoluteTimeRangeHeading: i18n.translate(
    'sharedUXPackages.dateRangePicker.settingsPanel.absoluteTimeRangeHeading',
    { defaultMessage: 'Absolute time range' }
  ),
  timePrecisionPrompt: i18n.translate(
    'sharedUXPackages.dateRangePicker.settingsPanel.timePrecisionPrompt',
    { defaultMessage: 'Show timestamps with precision of:' }
  ),
  defaultDateFormatDescription: (example: string) =>
    i18n.translate('sharedUXPackages.dateRangePicker.settingsPanel.defaultDateFormatDescription', {
      defaultMessage: 'Dates are shown as `{example}`, the default format.',
      values: { example },
    }),
  customDateFormatDescription: (example: string) =>
    i18n.translate('sharedUXPackages.dateRangePicker.settingsPanel.customDateFormatDescription', {
      defaultMessage: 'Dates are shown as `{example}`, a custom format set by your administrator.',
      values: { example },
    }),
  incompatibleDateFormatDescription: (example: string, customFormat: string) =>
    i18n.translate(
      'sharedUXPackages.dateRangePicker.settingsPanel.incompatibleDateFormatDescription',
      {
        defaultMessage:
          "Dates are shown as `{example}`, the default format. The custom format set by your administrator (`{customFormat}`) is not compatible with this time picker because it's missing important parts.",
        values: { example, customFormat },
      }
    ),
  timePrecisionCustomDateFormat: i18n.translate(
    'sharedUXPackages.dateRangePicker.settingsPanel.timePrecisionCustomDateFormat',
    {
      defaultMessage:
        "Time precision cannot be changed because it's determined by the custom format.",
    }
  ),
  advancedSettingsLink: i18n.translate(
    'sharedUXPackages.dateRangePicker.settingsPanel.advancedSettingsLink',
    { defaultMessage: 'Advanced settings' }
  ),
};

export const autoRefreshButtonTexts = {
  pauseAriaLabel: (timeRemainingLabel: string) =>
    i18n.translate('sharedUXPackages.dateRangePicker.autoRefreshButton.pauseAriaLabel', {
      defaultMessage:
        'Auto-refresh active, next refresh in {timeRemainingLabel}. Activate to pause.',
      values: { timeRemainingLabel },
    }),
  resumeAriaLabel: (intervalCountdownLabel: string) =>
    i18n.translate('sharedUXPackages.dateRangePicker.autoRefreshButton.resumeAriaLabel', {
      defaultMessage:
        'Auto-refresh paused, refresh interval is {intervalCountdownLabel}. Activate to resume.',
      values: { intervalCountdownLabel },
    }),
};

export const refreshIntervalTexts = {
  label: i18n.translate('sharedUXPackages.dateRangePicker.refreshInterval.label', {
    defaultMessage: 'Refresh every',
  }),
  intervalCountAriaLabel: i18n.translate(
    'sharedUXPackages.dateRangePicker.refreshInterval.intervalCountAriaLabel',
    { defaultMessage: 'Refresh interval count' }
  ),
  intervalUnitAriaLabel: i18n.translate(
    'sharedUXPackages.dateRangePicker.refreshInterval.intervalUnitAriaLabel',
    { defaultMessage: 'Refresh interval unit' }
  ),
  unitSeconds: i18n.translate('sharedUXPackages.dateRangePicker.refreshInterval.unitSeconds', {
    defaultMessage: 'seconds',
  }),
  unitMinutes: i18n.translate('sharedUXPackages.dateRangePicker.refreshInterval.unitMinutes', {
    defaultMessage: 'minutes',
  }),
  unitHours: i18n.translate('sharedUXPackages.dateRangePicker.refreshInterval.unitHours', {
    defaultMessage: 'hours',
  }),
};

export const autoRefreshPanelTexts = {
  doneButton: i18n.translate('sharedUXPackages.dateRangePicker.autoRefreshPanel.doneButton', {
    defaultMessage: 'Done',
  }),
};

export const mainPanelTexts = {
  presetsLabel: i18n.translate('sharedUXPackages.dateRangePicker.mainPanel.presetsLabel', {
    defaultMessage: 'Presets',
  }),
  recentLabel: i18n.translate('sharedUXPackages.dateRangePicker.mainPanel.recentLabel', {
    defaultMessage: 'Recent',
  }),
  calendarPanelTitle: i18n.translate(
    'sharedUXPackages.dateRangePicker.mainPanel.calendarPanelTitle',
    { defaultMessage: 'Calendar' }
  ),
  customTimeRangePanelTitle: i18n.translate(
    'sharedUXPackages.dateRangePicker.mainPanel.customTimeRangePanelTitle',
    { defaultMessage: 'Custom range' }
  ),
  autoRefreshPanelTitle: i18n.translate(
    'sharedUXPackages.dateRangePicker.mainPanel.autoRefreshPanelTitle',
    { defaultMessage: 'Auto-refresh' }
  ),
  autoRefreshEveryLabel: (count: number, unit: AutoRefreshIntervalUnit) =>
    i18n.translate('sharedUXPackages.dateRangePicker.mainPanel.autoRefreshEveryLabel', {
      defaultMessage: 'Every {count} {unit, select, s {sec} m {min} h {hr} other {}}',
      values: { count, unit },
    }),
  autoRefreshDisabledLabel: i18n.translate(
    'sharedUXPackages.dateRangePicker.mainPanel.autoRefreshDisabledLabel',
    { defaultMessage: 'Disabled' }
  ),
  savePresetTooltip: i18n.translate(
    'sharedUXPackages.dateRangePicker.mainPanel.savePresetTooltip',
    { defaultMessage: 'Save input range as preset and apply it' }
  ),
  deletePresetAriaLabel: i18n.translate(
    'sharedUXPackages.dateRangePicker.mainPanel.deletePresetAriaLabel',
    { defaultMessage: 'Delete preset' }
  ),
  optionOutOfRangeTooltip: i18n.translate(
    'sharedUXPackages.dateRangePicker.mainPanel.optionOutOfRangeTooltip',
    { defaultMessage: 'Outside the allowed time range' }
  ),
  settingsAriaLabel: i18n.translate(
    'sharedUXPackages.dateRangePicker.mainPanel.settingsAriaLabel',
    { defaultMessage: 'Settings' }
  ),
};

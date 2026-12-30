/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useState } from 'react';
import moment from 'moment';

import { EuiFlexGroup, EuiSwitch, EuiButtonGroup, EuiText, useGeneratedHtmlId } from '@elastic/eui';

import type { TimePrecision } from '../types';
import { DEFAULT_DATE_FORMAT } from '../constants';

import {
  PanelContainer,
  PanelHeader,
  PanelBody,
  PanelBodySection,
  PanelBodySectionInfo,
  SubPanelHeading,
} from '../date_range_picker_panel_ui';
import { AutoRefresh } from '../settings/auto_refresh';
import { useDateRangePickerContext } from '../date_range_picker_context';
import { settingsPanelTexts } from '../translations';
import { useTimeZoneDisplay } from '../hooks/use_time_zone_display';
import { applyTimePrecision, resolveDateFormat } from '../format';

const ADVANCED_SETTINGS_URL_TIME_ZONE = '/app/management/kibana/settings?query=dateFormat:tz';
const ADVANCED_SETTINGS_URL_DATE_FORMAT = '/app/management/kibana/settings?query=dateFormat';

const getTimeZoneDescription = (timeZone: string | undefined, offset: string | null): string => {
  if (timeZone === 'Browser') {
    return settingsPanelTexts.timeFormatDescription(
      settingsPanelTexts.timeZoneBrowserLocale(offset ?? '')
    );
  }
  if (timeZone) {
    return settingsPanelTexts.timeFormatDescription(`${timeZone} (${offset})`);
  }

  const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!browserTimeZone) {
    return settingsPanelTexts.timeZoneUnsetDescription;
  }
  return settingsPanelTexts.timeZoneUnsetBrowserDescription(
    offset ? `${browserTimeZone} (${offset})` : browserTimeZone
  );
};

/**
 * Describes the date format in use with an example, and shows the pattern of a
 * custom `dateFormat` the picker can't use. `timePrecision` is `undefined` when
 * there is no precision control.
 */
const getDateFormatDescription = (
  sampleDate: Date,
  timePrecision: TimePrecision | undefined,
  dateFormat: string | undefined
): string => {
  const sample = moment(sampleDate);
  const customFormat = resolveDateFormat(dateFormat);

  if (customFormat) {
    const description = settingsPanelTexts.customDateFormatDescription(
      sample.format(customFormat.display)
    );
    return timePrecision === undefined
      ? description
      : `${description} ${settingsPanelTexts.timePrecisionCustomDateFormat}`;
  }

  const defaultExample = sample.format(applyTimePrecision(DEFAULT_DATE_FORMAT, timePrecision));
  const unusableFormat = dateFormat?.trim();
  if (unusableFormat) {
    return settingsPanelTexts.incompatibleDateFormatDescription(defaultExample, unusableFormat);
  }
  return settingsPanelTexts.defaultDateFormatDescription(defaultExample);
};

/**
 * Settings panel for the date range picker, accessible from the main panel gear button.
 */
export function SettingsPanel() {
  const {
    settings,
    onSettingsChange,
    hasAutoRefresh,
    timeZone,
    prependBasePath,
    canAccessAdvancedSettings,
    transformOptions,
  } = useDateRangePickerContext();
  const { dateFormat } = transformOptions;
  const isCustomDateFormatUsed = resolveDateFormat(dateFormat) !== undefined;
  const showDateFormatLink = Boolean(dateFormat?.trim()) && canAccessAdvancedSettings;
  const [sampleDate] = useState(() => new Date());
  const dateFormatDescriptionId = useGeneratedHtmlId({ prefix: 'dateFormatDescription' });

  const handleRoundRelativeTimeChange = useCallback(() => {
    onSettingsChange({ ...settings, roundRelativeTime: !settings.roundRelativeTime });
  }, [settings, onSettingsChange]);

  const timePrecision = settings.timePrecision;
  const handleTimePrecisionChange = useCallback(
    (id: string) => {
      onSettingsChange({ ...settings, timePrecision: id as TimePrecision });
    },
    [settings, onSettingsChange]
  );

  const timePrecisionOptions = [
    { id: 'none', label: settingsPanelTexts.timePrecisionNone },
    { id: 's', label: settingsPanelTexts.timePrecisionSeconds },
    { id: 'ms', label: settingsPanelTexts.timePrecisionMilliseconds },
  ];

  const timeZoneDisplayAbbr = useTimeZoneDisplay(timeZone ?? 'Browser', null, true);
  const timeZoneDescription = getTimeZoneDescription(timeZone, timeZoneDisplayAbbr);
  const dateFormatDescription = getDateFormatDescription(sampleDate, timePrecision, dateFormat);

  return (
    <PanelContainer data-test-subj="dateRangePickerSettingsPanel">
      <PanelHeader>
        <SubPanelHeading>{settingsPanelTexts.heading}</SubPanelHeading>
      </PanelHeader>
      <PanelBody spacingSide="both">
        <PanelBodySection>
          <EuiFlexGroup gutterSize="l" direction="column">
            {hasAutoRefresh && settings.autoRefresh ? (
              <AutoRefresh autoRefresh={settings.autoRefresh} />
            ) : null}
            <PanelBodySectionInfo
              heading={settingsPanelTexts.timeZoneHeading}
              markdown={timeZoneDescription}
              linkLabel={
                canAccessAdvancedSettings ? settingsPanelTexts.advancedSettingsLink : undefined
              }
              linkHref={
                canAccessAdvancedSettings
                  ? prependBasePath(ADVANCED_SETTINGS_URL_TIME_ZONE)
                  : undefined
              }
            />
            <PanelBodySectionInfo heading={settingsPanelTexts.relativeTimeRangeHeading}>
              <EuiSwitch
                label={settingsPanelTexts.roundRelativeTimeLabel}
                checked={settings.roundRelativeTime}
                onChange={handleRoundRelativeTimeChange}
                compressed
                data-test-subj="dateRangePickerSettingRoundRelativeTime"
              />
            </PanelBodySectionInfo>
            <PanelBodySectionInfo
              heading={settingsPanelTexts.absoluteTimeRangeHeading}
              markdown={dateFormatDescription}
              markdownDescriptionId={dateFormatDescriptionId}
              linkLabel={showDateFormatLink ? settingsPanelTexts.advancedSettingsLink : undefined}
              linkHref={
                showDateFormatLink ? prependBasePath(ADVANCED_SETTINGS_URL_DATE_FORMAT) : undefined
              }
            >
              {timePrecision !== undefined ? (
                <>
                  <EuiText size="s" component="p">
                    {settingsPanelTexts.timePrecisionPrompt}
                  </EuiText>
                  <EuiButtonGroup
                    legend={settingsPanelTexts.timePrecisionLabel}
                    options={timePrecisionOptions}
                    idSelected={isCustomDateFormatUsed ? '' : timePrecision}
                    onChange={handleTimePrecisionChange}
                    isDisabled={isCustomDateFormatUsed}
                    hasAriaDisabled
                    aria-describedby={dateFormatDescriptionId}
                    buttonSize="compressed"
                    isFullWidth
                    data-test-subj="dateRangePickerSettingTimePrecision"
                  />
                </>
              ) : null}
            </PanelBodySectionInfo>
          </EuiFlexGroup>
        </PanelBodySection>
      </PanelBody>
    </PanelContainer>
  );
}
SettingsPanel.PANEL_ID = 'settings-panel';

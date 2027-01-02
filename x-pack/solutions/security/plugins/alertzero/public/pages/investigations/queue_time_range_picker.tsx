/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { map } from 'rxjs';
import { css } from '@emotion/react';
import {
  DateRangePicker,
  type DateRangePickerOnChangeProps,
  type DateRangePickerSettings,
  type TimeWindowButtonsConfig,
} from '@kbn/date-range-picker';
import { useDateRangePickerPresets, type PresetItem } from '@kbn/date-range-picker-presets';
import type { CoreStart } from '@kbn/core/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { TimeRange } from '@kbn/es-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { DATE_FORMAT_ID, DATE_FORMAT_TZ_ID } from '@kbn/management-settings-ids';
import { useObservable } from '@kbn/use-observable';

export interface QueueTimeRangePickerProps {
  /** Date math bounds on the creation time. */
  from: string;
  to: string;
  /** The picker's short form, for a narrow toolbar. */
  collapsed?: boolean;
  onChange: (from: string, to: string) => void;
}

const DEFAULT_SETTINGS: DateRangePickerSettings = { roundRelativeTime: false };

/** Previous, Zoom out and Next. Zoom out widens the range by a quarter on each side. */
const TIME_WINDOW_BUTTONS: TimeWindowButtonsConfig = {
  showShiftArrows: true,
  showZoomOut: true,
  showZoomIn: false,
  zoomFactor: 0.5,
};

/**
 * The picker's documented width properties: 15rem while editing (instead of 29rem) keeps the
 * Save view button in the toolbar when the input opens.
 */
const pickerWidthCss = css`
  --kbnDateRangePickerWidthRestricted: 15rem;
  --kbnDateRangePickerInputWidthAuto: 15rem;
`;

const toRecent = (ranges: TimeRange[]): PresetItem[] =>
  ranges.map(({ from, to }) => ({ start: from, end: to }));

/** A range that matches a preset reads as its label ("last 7 days"), like the presets list. */
const toPickerValue = (from: string, to: string, presets: readonly PresetItem[]): string => {
  const preset = presets.find(({ start, end }) => start === from && end === to);
  return preset?.label ? preset.label.toLowerCase() : `${from} to ${to}`;
};

/**
 * The creation-time range: Kibana's date range picker with the user's presets and recently used
 * ranges, shared with the search bar, and the time window buttons beside it. No Refresh: a new
 * range already reloads the queue.
 */
export const QueueTimeRangePicker: React.FC<QueueTimeRangePickerProps> = ({
  from,
  to,
  collapsed = false,
  onChange,
}) => {
  const {
    services: { uiSettings, http, notifications, data },
  } = useKibana<CoreStart & { data: DataPublicPluginStart }>();
  const [settings, setSettings] = useState<DateRangePickerSettings>(DEFAULT_SETTINGS);
  const [isInvalid, setIsInvalid] = useState(false);

  const { presets, onPresetSave, onPresetDelete } = useDateRangePickerPresets({
    service: data.dateRangePickerPresets,
    persistenceEnabled: true,
    notifications,
  });

  const { history } = data.query.timefilter;
  const recent$ = useMemo(() => history.get$().pipe(map(toRecent)), [history]);
  const recent = useObservable(recent$, toRecent(history.get()));

  const inputDateFormats = useMemo(() => [uiSettings.get<string>(DATE_FORMAT_ID)], [uiSettings]);
  const timeZone = uiSettings.get<string>(DATE_FORMAT_TZ_ID);

  const handleChange = useCallback(
    ({ start, end, isInvalid: isRangeInvalid }: DateRangePickerOnChangeProps) => {
      setIsInvalid(isRangeInvalid);
      if (isRangeInvalid) {
        return;
      }
      history.add({ from: start, to: end });
      onChange(start, end);
    },
    [history, onChange]
  );

  return (
    <div css={pickerWidthCss}>
      <DateRangePicker
        value={toPickerValue(from, to, presets)}
        onChange={handleChange}
        onInputChange={() => setIsInvalid(false)}
        isInvalid={isInvalid}
        compressed
        collapsed={collapsed}
        width="auto"
        showTimeWindowButtons={TIME_WINDOW_BUTTONS}
        presets={presets}
        recent={recent}
        onPresetSave={onPresetSave}
        onPresetDelete={onPresetDelete}
        settings={settings}
        onSettingsChange={setSettings}
        inputDateFormats={inputDateFormats}
        timeZone={timeZone}
        prependBasePath={http.basePath.prepend}
        data-test-subj="alertzeroInvestigationsCreatedRange"
      />
    </div>
  );
};

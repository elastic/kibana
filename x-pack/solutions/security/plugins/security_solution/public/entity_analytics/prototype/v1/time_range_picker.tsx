/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useDispatch } from 'react-redux-v7';
import moment from 'moment';
import {
  DateRangePicker,
  type DateRangePickerOnChangeProps,
  type DateRangePickerSettings,
  type FirstDayOfWeek,
} from '@kbn/date-range-picker';
import { useDateRangePickerPresets } from '@kbn/date-range-picker-presets';
import { useKibana } from '../../../common/lib/kibana';
import { useDeepEqualSelector } from '../../../common/hooks/use_selector';
import { useSyncTimerangeUrlParam } from '../../../common/hooks/search_bar/use_sync_timerange_url_param';
import { formatDate } from '../../../common/components/super_date_picker';
import { inputsActions, inputsSelectors } from '../../../common/store/inputs';
import { InputsModelId } from '../../../common/store/inputs/constants';

/** What the Security time range starts as, until something sets it. */
const SECURITY_DEFAULT = 'now/d';
const DEFAULT_FROM = 'now-30d';
const DEFAULT_TO = 'now';

let isDefaultApplied = false;

/**
 * v.1 Entity analytics opens on the last 30 days: once per page load, replace the untouched
 * Security default ("Today"). A range picked by the user or carried in the URL is left alone.
 */
export const useLast30DaysByDefault = () => {
  const dispatch = useDispatch();
  const { fromStr, toStr } = useDeepEqualSelector(inputsSelectors.globalTimeRangeSelector);
  useEffect(() => {
    if (isDefaultApplied) return;
    isDefaultApplied = true;
    if (fromStr !== SECURITY_DEFAULT || toStr !== SECURITY_DEFAULT) return;
    dispatch(
      inputsActions.setRelativeRangeDatePicker({
        id: InputsModelId.global,
        fromStr: DEFAULT_FROM,
        toStr: DEFAULT_TO,
        from: formatDate(DEFAULT_FROM),
        to: formatDate(DEFAULT_TO, { roundUp: true }),
      })
    );
    // Once, with the range the page opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
};

const isRelative = (bound: string) => bound.includes('now');

/**
 * The Kibana date range picker (the one in the search bar of Discover and of All entities) on its
 * own, reading and setting the Security time range. Every page that follows that range, All
 * entities included, stays in step with it.
 */
export const GlobalTimeRangePicker: React.FC = () => {
  const dispatch = useDispatch();
  const { data, notifications, uiSettings, http, application } = useKibana().services;
  const { from, to, fromStr, toStr } = useDeepEqualSelector(
    inputsSelectors.globalTimeRangeSelector
  );
  const [settings, setSettings] = useState<DateRangePickerSettings>({
    roundRelativeTime: false,
    timePrecision: 'none',
  });
  const [isInvalid, setIsInvalid] = useState(false);
  const { presets, onPresetSave, onPresetDelete } = useDateRangePickerPresets({
    service: data.dateRangePickerPresets,
    persistenceEnabled: true,
    notifications,
  });
  useSyncTimerangeUrlParam();

  const onChange = useCallback(
    ({ start, end, isInvalid: isRangeInvalid }: DateRangePickerOnChangeProps) => {
      setIsInvalid(isRangeInvalid);
      if (isRangeInvalid) return;
      const id = InputsModelId.global;
      if (!isRelative(start) && !isRelative(end)) {
        dispatch(
          inputsActions.setAbsoluteRangeDatePicker({ id, from: formatDate(start), to: formatDate(end) })
        );
        return;
      }
      const range = {
        id,
        fromStr: start,
        toStr: end,
        from: formatDate(start),
        to: formatDate(end, { roundUp: true }),
      };
      // As the Security date picker stores them: "Today" (same bound twice) counts as absolute.
      dispatch(
        start === end
          ? inputsActions.setAbsoluteRangeDatePicker(range)
          : inputsActions.setRelativeRangeDatePicker(range)
      );
    },
    [dispatch]
  );

  const dayOfWeek: string = uiSettings.get('dateFormat:dow');
  const calendarOptions = useMemo(
    () => ({ firstDayOfWeek: moment.weekdays().indexOf(dayOfWeek) as FirstDayOfWeek }),
    [dayOfWeek]
  );
  const dateFormat: string | undefined = uiSettings.get('dateFormat');
  const inputDateFormats = useMemo(() => (dateFormat ? [dateFormat] : undefined), [dateFormat]);

  return (
    <DateRangePicker
      data-test-subj="eaOverviewTimeRangePicker"
      value={`${fromStr ?? from} to ${toStr ?? to}`}
      onChange={onChange}
      onInputChange={() => setIsInvalid(false)}
      isInvalid={isInvalid}
      width="auto"
      compressed
      showTimeWindowButtons
      presets={presets}
      onPresetSave={onPresetSave}
      onPresetDelete={onPresetDelete}
      settings={settings}
      onSettingsChange={setSettings}
      inputDateFormats={inputDateFormats}
      timeZone={uiSettings.get('dateFormat:tz')}
      calendarOptions={calendarOptions}
      prependBasePath={http.basePath.prepend}
      canAccessAdvancedSettings={Boolean(application.capabilities.advancedSettings?.save)}
    />
  );
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect } from 'react';
import { useDispatch } from 'react-redux-v7';
import { useDeepEqualSelector } from '../../../common/hooks/use_selector';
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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { useSelector } from 'react-redux-v7';
import { Redirect, useLocation, useParams } from 'react-router-dom';

import moment from 'moment';
import { encode } from '@kbn/rison';
import { ALERT_WORKFLOW_STATUS } from '@kbn/rule-data-utils';
import type { FilterControlConfig } from '@kbn/alerts-ui-shared';
import { formatPageFilterSearchParam } from '@kbn/securitysolution-alerts-page-url';
import { ALERTS_PATH, DEFAULT_ALERTS_INDEX } from '../../../../common/constants';
import { URL_PARAM_KEY } from '../../../common/hooks/use_url_state';
import { useSpaceId } from '../../../common/hooks/use_space_id';
import { inputsSelectors } from '../../../common/store';
import { FLYOUT_V2_URL_PARAM } from '../../../flyout_v2/shared/url_state/flyout_v2_url_param';
import { resolveFlyoutV2Params } from './utils';

export const AlertDetailsRedirect = () => {
  const { alertId } = useParams<{ alertId: string }>();
  const { search } = useLocation();
  const searchParams = new URLSearchParams(search);
  const timestamp = searchParams.get('timestamp');
  const indexParam = searchParams.get('index');
  // Links without an `index` parameter fall back to the alerts alias of the current space. The
  // flyout looks the alert up with a `term` query on `_index`, which matches the alias.
  const spaceId = useSpaceId();

  const getInputSelector = useMemo(() => inputsSelectors.inputsSelector(), []);
  const inputState = useSelector(getInputSelector);
  const { linkTo: globalLinkTo, timerange: globalTimerange } = inputState.global;
  const { linkTo: timelineLinkTo, timerange: timelineTimerange } = inputState.timeline;

  // Default to the existing global timerange if we don't get this query param for whatever reason
  const fromTime = timestamp ?? globalTimerange.from;
  // Add 5 minutes to the alert timestamp as the alert table is non-inclusive of the end time
  // This also provides padding time if the user clears the `_id` filter after redirect to see other alerts
  const toTime = moment(timestamp ?? globalTimerange.to).add('5', 'minutes');

  const timerange = encode({
    global: {
      [URL_PARAM_KEY.timerange]: {
        kind: 'absolute',
        from: fromTime,
        to: toTime,
      },
      linkTo: globalLinkTo,
    },
    timeline: {
      [URL_PARAM_KEY.timerange]: timelineTimerange,
      linkTo: timelineLinkTo,
    },
  });

  const kqlAppQuery = encode({ language: 'kuery', query: `_id: ${alertId}` });

  const statusPageFilter: FilterControlConfig = {
    field_name: ALERT_WORKFLOW_STATUS,
    title: 'Status',
    selected_options: [],
    exists_selected: false,
  };

  const pageFiltersQuery = encode(formatPageFilterSearchParam([statusPageFilter]));

  // The redirect happens only once, so wait for the active space before building the fallback.
  if (!indexParam && !spaceId) {
    return null;
  }
  const index = indexParam ?? `${DEFAULT_ALERTS_INDEX}-${spaceId}`;

  const currentFlyoutV2Params = searchParams.get(FLYOUT_V2_URL_PARAM);

  const urlParams = new URLSearchParams({
    [URL_PARAM_KEY.appQuery]: kqlAppQuery,
    [URL_PARAM_KEY.timerange]: timerange,
    [URL_PARAM_KEY.pageFilter]: pageFiltersQuery,
    [FLYOUT_V2_URL_PARAM]: resolveFlyoutV2Params({ index, alertId }, currentFlyoutV2Params),
  });

  const url = `${ALERTS_PATH}?${urlParams.toString()}`;

  return <Redirect to={url} />;
};

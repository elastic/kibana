/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEEDS_ACTION_STATUSES } from '../../../components/entities/significant_event/significant_event_status';
import {
  useSignificantEventsList,
  type SignificantEventsListParams,
} from '../../../data/significant_events/use_significant_events_list';

const HOMEPAGE_EVENTS_COUNT = 8;
const HOMEPAGE_EVENTS_LOOKBACK = 'now-30d';

const PARAMS: SignificantEventsListParams = {
  from: HOMEPAGE_EVENTS_LOOKBACK,
  to: 'now',
  search: '',
  status: NEEDS_ACTION_STATUSES,
  severity: [],
  investigation: [],
  entities: [],
  unassigned: false,
  page: 1,
  perPage: HOMEPAGE_EVENTS_COUNT,
  sortField: 'updated_at',
  sortOrder: 'desc',
};

/**
 * The newest significant events that still need action (active or recovering) from the last 30
 * days, the same list the Events page reads, so the investigation state polling is shared.
 */
export const useHomepageSignificantEvents = () => useSignificantEventsList(PARAMS);

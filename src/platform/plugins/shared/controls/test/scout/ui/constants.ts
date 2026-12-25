/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Controls are only reachable through a dashboard, so the tests reuse the dashboard fixtures
export const CONTROLS_DASHBOARD_ARCHIVE =
  'src/platform/test/functional/fixtures/kbn_archiver/dashboard/current/kibana';
export const CONTROLS_DASHBOARD_TITLE = 'control group settings test dashboard';
export const OPTIONS_LIST_DASHBOARD_TITLE = 'Test Options List Control';

// Holds the animals-runtime-field data view, with a runtime field that is the upper-cased first letter
// of the sound, and a dashboard with a pie chart of the sounds
export const RUNTIME_FIELD_ARCHIVE =
  'src/platform/test/functional/fixtures/kbn_archiver/dashboard/current/options_list_runtime_fields';
export const RUNTIME_FIELD_DASHBOARD_TITLE = 'Test Options List on Runtime Field';
export const ANIMALS_DATA_VIEW_TITLE = 'animals-*';
// Covers every document in the animals-* indices
export const ANIMALS_TIME_RANGE = {
  from: '2018-01-01T00:00:00.000Z',
  to: '2018-04-13T00:00:00.000Z',
};

export const LOGSTASH_DATA_VIEW_TITLE = 'logstash-*';

// The flights archive has fixed dates, unlike the sample data set of the same name
export const FLIGHTS_DATA_VIEW_TITLE = 'kibana_sample_data_flights';
export const FLIGHTS_TIME_FIELD = 'timestamp';
export const FLIGHTS_TIME_RANGE = {
  from: '2018-10-22T00:00:00.000Z',
  to: '2018-12-03T00:00:00.000Z',
};

// EuiSelectable's list scrolls without being focusable once it overflows (https://github.com/elastic/eui/issues/9517)
export const DATA_VIEW_PICKER_LIST_A11Y_EXCLUDE =
  '[data-test-subj="data-view-picker-popover"] .euiSelectableList__list';

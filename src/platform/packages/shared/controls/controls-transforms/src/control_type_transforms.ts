/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ESQL_CONTROL,
  OPTIONS_LIST_CONTROL,
  RANGE_SLIDER_CONTROL,
  TIME_SLIDER_CONTROL,
} from '@kbn/controls-constants';

export function transformControlType(type: string): string {
  if (type === 'timeSlider') {
    return TIME_SLIDER_CONTROL;
  }

  if (type === 'rangeSliderControl') {
    return RANGE_SLIDER_CONTROL;
  }

  if (type === 'optionsListControl') {
    return OPTIONS_LIST_CONTROL;
  }

  if (type === 'esqlControl') {
    return ESQL_CONTROL;
  }

  return type;
}

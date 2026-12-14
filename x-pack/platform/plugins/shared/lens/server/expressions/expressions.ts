/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup } from '@kbn/core/server';
import type { ExpressionsServerSetup } from '@kbn/expressions-plugin/server';
import { counterRate } from '../../common/expressions/defs/counter_rate';
import { formatColumn } from '../../common/expressions/defs/format_column';
import { mapToColumns } from '../../common/expressions/defs/map_to_columns/map_to_columns';
import { getDateHistogramTextBased } from '../../common/expressions/defs/date_histogram';
import { getTimeScale } from '../../common/expressions/defs/time_scale/time_scale';
import { getDatatable } from '../../common/expressions/defs/datatable/datatable';
import {
  formulaIntervalFn,
  formulaNowFn,
  formulaTimeRangeFn,
} from '../../common/expressions/defs/formula_context/context_fns';
import { getDatatableUtilitiesFactory, getFormatFactory, getTimeZoneFactory } from './utils';

import type { PluginStartContract } from '../plugin';

export const setupExpressions = (
  core: CoreSetup<PluginStartContract>,
  expressions: ExpressionsServerSetup
) => {
  [
    formulaNowFn,
    formulaIntervalFn,
    formulaTimeRangeFn,
    counterRate,
    formatColumn,
    mapToColumns,
    getDatatable(getFormatFactory(core)),
    getTimeScale(getDatatableUtilitiesFactory(core), getTimeZoneFactory(core)),
    getDateHistogramTextBased(getDatatableUtilitiesFactory(core), getTimeZoneFactory(core)),
  ].forEach((expressionFn) => expressions.registerFunction(expressionFn));
};

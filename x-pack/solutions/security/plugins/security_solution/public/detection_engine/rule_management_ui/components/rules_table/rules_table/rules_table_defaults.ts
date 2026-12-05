/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FilterOptions, SortingOptions } from '../../../../rule_management/logic/types';

import { AllRulesTabs } from '../constants';

export const getFilterOptionsForTab = (
  filterOptions: FilterOptions,
  tabName?: string
): FilterOptions =>
  tabName === AllRulesTabs.monitoring
    ? { ...filterOptions, severities: undefined, ruleTypes: undefined }
    : filterOptions;

export const DEFAULT_FILTER_OPTIONS: FilterOptions = {
  filter: '',
  tags: [],
  showCustomRules: false,
  showElasticRules: false,
  enabled: undefined,
  ruleExecutionStatus: undefined,
  ruleTypes: undefined,
  severities: undefined,
  gapFillStatuses: undefined,
};
export const DEFAULT_SORTING_OPTIONS: SortingOptions = {
  field: 'enabled',
  order: 'desc',
};
export const DEFAULT_PAGE = 1;
export const DEFAULT_RULES_PER_PAGE = 20;

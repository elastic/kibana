/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  FindRuleTemplatesRequest,
  FindRuleTemplatesSortField,
} from '@kbn/alerting-v2-schemas';
import { assertAllFieldsMapped, type Complete } from '../mapper_types';

export interface FindRuleTemplatesUiParams {
  page?: number;
  perPage?: number;
  search?: string;
  tags?: string[];
  excludedTags?: string[];
  sortField?: FindRuleTemplatesSortField;
  sortOrder?: 'asc' | 'desc';
}

export const toFindRuleTemplatesRequest = ({
  page,
  perPage,
  search,
  tags,
  excludedTags,
  sortField,
  sortOrder,
  ...rest
}: FindRuleTemplatesUiParams): Complete<FindRuleTemplatesRequest> => {
  assertAllFieldsMapped(rest);
  return {
    page,
    per_page: perPage,
    search,
    tags,
    excluded_tags: excludedTags,
    sort_field: sortField,
    sort_order: sortOrder,
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { CoreStart, useService } from '@kbn/core-di-browser';
import { getCreateRuleRoute } from '@kbn/rule-data-utils';
import { filterAndCountRuleTypes } from '@kbn/response-ops-rule-form';
import {
  EMPTY_SECTION_RESULT,
  LOADING_SECTION_RESULT,
  MAX_RESULTS_PER_SECTION,
  type RuleCreateSearchItem,
  type RuleCreateSearchSectionResult,
} from '../components/rule_create_search';
import { useClassicRuleTypes } from './use_classic_rule_types';

export interface ClassicSearchSectionHandlers {
  /** Called after navigating to the classic create rule page, to close the create rule flyout. */
  readonly onClose: () => void;
}

/** Searches the authorized classic rule types for the "Classic rule types" create rule search section. */
export const useClassicSearchSection = (
  query: string,
  { onClose }: ClassicSearchSectionHandlers
): RuleCreateSearchSectionResult => {
  const { navigateToApp } = useService(CoreStart('application'));

  const trimmedQuery = query.trim();
  const hasQuery = trimmedQuery !== '';

  const { ruleTypeIndex, isLoading } = useClassicRuleTypes({ enabled: hasQuery });

  return useMemo<RuleCreateSearchSectionResult>(() => {
    if (!hasQuery) {
      return EMPTY_SECTION_RESULT;
    }

    if (isLoading) {
      return LOADING_SECTION_RESULT;
    }

    const [matches] = filterAndCountRuleTypes(ruleTypeIndex, null, trimmedQuery);

    const items: RuleCreateSearchItem[] = matches
      .slice(0, MAX_RESULTS_PER_SECTION)
      .map(({ id, name, description }) => ({
        id,
        title: name,
        description: description ?? undefined,
        onSelect: () => {
          navigateToApp('rules', { path: getCreateRuleRoute(id) });
          onClose();
        },
      }));

    return { items, isLoading: false };
  }, [hasQuery, isLoading, navigateToApp, onClose, ruleTypeIndex, trimmedQuery]);
};

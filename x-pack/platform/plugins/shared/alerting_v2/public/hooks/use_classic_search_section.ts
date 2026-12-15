/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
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
import { useIsClassicRulesAppAccessible } from './use_is_classic_rules_app_accessible';

export interface ClassicSearchSectionHandlers {
  /** Called after navigating to the classic create rule page, to close the create rule flyout. */
  readonly onClose: () => void;
}

/** Searches the authorized classic rule types, while the classic `rules` app is accessible, for the "Classic rule types" create rule search section. */
export const useClassicSearchSection = (
  query: string,
  { onClose }: ClassicSearchSectionHandlers
): RuleCreateSearchSectionResult => {
  const { navigateToApp } = useService(CoreStart('application'));

  const trimmedQuery = query.trim();
  const isClassicRulesAppAccessible = useIsClassicRulesAppAccessible();
  const canSearch = isClassicRulesAppAccessible && trimmedQuery !== '';

  const { ruleTypeIndex, isLoading } = useClassicRuleTypes({ enabled: canSearch });

  return useMemo<RuleCreateSearchSectionResult>(() => {
    if (!canSearch) {
      return EMPTY_SECTION_RESULT;
    }

    if (isLoading) {
      return LOADING_SECTION_RESULT;
    }

    const [matches] = filterAndCountRuleTypes(ruleTypeIndex, null, trimmedQuery);

    const items: RuleCreateSearchItem[] = [...matches]
      .sort((a, b) => Number(b.enabledInLicense) - Number(a.enabledInLicense))
      .slice(0, MAX_RESULTS_PER_SECTION)
      .map(({ id, name, description, enabledInLicense, minimumLicenseRequired }) => ({
        id,
        title: name,
        description: enabledInLicense
          ? (description ?? undefined)
          : i18n.translate('xpack.alertingV2.hooks.useClassicSearchSection.licenseRequired', {
              defaultMessage: 'Requires a {license} license.',
              values: { license: minimumLicenseRequired },
            }),
        isDisabled: !enabledInLicense,
        onSelect: () => {
          navigateToApp('rules', { path: getCreateRuleRoute(id) });
          onClose();
        },
      }));

    return { items, isLoading: false };
  }, [canSearch, isLoading, navigateToApp, onClose, ruleTypeIndex, trimmedQuery]);
};

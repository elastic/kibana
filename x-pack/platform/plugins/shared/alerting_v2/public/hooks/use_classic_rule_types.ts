/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useGetRuleTypesPermissions } from '@kbn/alerts-ui-shared';
import { PluginStart } from '@kbn/core-di';
import { CoreStart, useService } from '@kbn/core-di-browser';
import type {
  RuleTypeIndexWithDescriptions,
  RuleTypeWithDescription,
} from '@kbn/response-ops-rule-form';
import type { TriggersAndActionsUIPublicPluginStart } from '@kbn/triggers-actions-ui-plugin/public';

export interface UseClassicRuleTypesParams {
  /** Defers loading the classic catalog until it is needed. */
  readonly enabled?: boolean;
}

export interface UseClassicRuleTypesResult {
  /** Classic rule types the user can create, excluding `requiresAppContext` ones. Includes the ones the license does not enable (`enabledInLicense: false`). */
  readonly ruleTypeIndex: RuleTypeIndexWithDescriptions;
  readonly isLoading: boolean;
}

/**
 * The rule types API also returns the types the user can only read. Creating needs `all` on at
 * least one of the consumers the type is authorized for. The license is not checked here: the
 * types it does not enable are kept so they can be shown as disabled.
 */
const canCreateRuleType = ({ authorizedConsumers }: RuleTypeWithDescription): boolean =>
  Object.values(authorizedConsumers).some(({ all }) => all);

/**
 * Loads the classic rule type catalog the same way the classic rule type modal does: the client
 * registry provides name and description, and the rule types API provides authorization. Only the
 * rule types the user can create are returned.
 */
export const useClassicRuleTypes = ({
  enabled = true,
}: UseClassicRuleTypesParams = {}): UseClassicRuleTypesResult => {
  const { ruleTypeRegistry } = useService<TriggersAndActionsUIPublicPluginStart>(
    PluginStart('triggersActionsUi')
  );
  const http = useService(CoreStart('http'));
  const { toasts } = useService(CoreStart('notifications'));

  const registeredRuleTypes = useMemo(
    () => ruleTypeRegistry.list().filter(({ requiresAppContext }) => !requiresAppContext),
    [ruleTypeRegistry]
  );

  const {
    ruleTypesState: { data: authorizedRuleTypeIndex, isLoading },
  } = useGetRuleTypesPermissions({ http, toasts, registeredRuleTypes, enabled });

  const ruleTypeIndex = useMemo<RuleTypeIndexWithDescriptions>(
    () =>
      new Map([...authorizedRuleTypeIndex].filter(([, ruleType]) => canCreateRuleType(ruleType))),
    [authorizedRuleTypeIndex]
  );

  return { ruleTypeIndex, isLoading };
};

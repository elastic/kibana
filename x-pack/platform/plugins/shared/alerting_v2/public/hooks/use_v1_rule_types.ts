/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useGetRuleTypesPermissions } from '@kbn/alerts-ui-shared';
import { CoreStart, PluginStart, useService } from '@kbn/core-di-browser';
import type { RuleTypeIndexWithDescriptions } from '@kbn/response-ops-rule-form';
import type { TriggersAndActionsUIPublicPluginStart } from '@kbn/triggers-actions-ui-plugin/public';

export interface UseV1RuleTypesParams {
  /** Defers loading the v1 catalog until it is needed. */
  readonly enabled?: boolean;
}

export interface UseV1RuleTypesResult {
  /** v1 rule types the user is authorized for, excluding `requiresAppContext` ones. */
  readonly ruleTypeIndex: RuleTypeIndexWithDescriptions;
  readonly isLoading: boolean;
}

/**
 * Loads the v1 (classic) rule type catalog the same way the v1 rule type modal does: the client
 * registry provides name and description, and the rule types API provides authorization.
 */
export const useV1RuleTypes = ({ enabled = true }: UseV1RuleTypesParams = {}): UseV1RuleTypesResult => {
  const { ruleTypeRegistry } = useService(
    PluginStart('triggersActionsUi')
  ) as TriggersAndActionsUIPublicPluginStart;
  const http = useService(CoreStart('http'));
  const { toasts } = useService(CoreStart('notifications'));

  const registeredRuleTypes = useMemo(
    () => ruleTypeRegistry.list().filter(({ requiresAppContext }) => !requiresAppContext),
    [ruleTypeRegistry]
  );

  const {
    ruleTypesState: { data: ruleTypeIndex, isLoading },
  } = useGetRuleTypesPermissions({ http, toasts, registeredRuleTypes, enabled });

  return { ruleTypeIndex, isLoading };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import {
  OBSERVABILITY_RULE_TYPE_IDS,
  STACK_RULE_TYPE_IDS_SUPPORTED_BY_OBSERVABILITY,
} from '@kbn/rule-data-utils';
import { useKibana } from '../../hooks/use_kibana';

const RULE_TYPES_PATH = '/api/alerting/rule_types';

// The rule types whose alerts an investigation can read.
const INVESTIGABLE_RULE_TYPE_IDS: readonly string[] = [
  ...OBSERVABILITY_RULE_TYPE_IDS,
  ...STACK_RULE_TYPE_IDS_SUPPORTED_BY_OBSERVABILITY,
];

export interface RuleTypeActionGroup {
  id: string;
  name: string;
}

export interface RuleTypeOption {
  id: string;
  name: string;
  /** Excludes the recovery group, since only an activation starts an investigation. */
  actionGroups: RuleTypeActionGroup[];
}

interface RuleTypesResponseItem {
  id: string;
  name: string;
  action_groups?: RuleTypeActionGroup[];
  recovery_action_group?: RuleTypeActionGroup;
}

/** Classic rule types the user can read whose alerts Nightshift can investigate. */
export const useRuleTypes = () => {
  const { http } = useKibana().services;
  return useQuery({
    queryKey: ['nightshift.ruleTypes'],
    queryFn: async ({ signal }): Promise<RuleTypeOption[]> => {
      const ruleTypes = await http.get<RuleTypesResponseItem[]>(RULE_TYPES_PATH, { signal });
      return ruleTypes
        .filter(({ id }) => INVESTIGABLE_RULE_TYPE_IDS.includes(id))
        .map(({ id, name, action_groups: actionGroups = [], recovery_action_group: recovery }) => ({
          id,
          name,
          actionGroups: actionGroups.filter((group) => group.id !== recovery?.id),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
  });
};

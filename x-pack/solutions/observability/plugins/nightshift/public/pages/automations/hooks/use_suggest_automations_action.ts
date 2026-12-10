/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { AppHeaderAction } from '../../../components/app_header';
import { MANAGE_AUTOMATIONS_PROMPT } from '../../ownership/ask_missing';
import { useAskNightshiftMessage } from '../../knowledge/wiki/use_ask_nightshift';

const manageLabel = i18n.translate('xpack.nightshift.automations.manage.label', {
  defaultMessage: 'Manage automations',
});

/**
 * The "Manage automations" action of the Automations page header: opens the agent with a short
 * draft. Undefined when there is no agent or the user can't manage automations.
 */
export const useSuggestAutomationsAction = (canManage: boolean): AppHeaderAction | undefined => {
  const ask = useAskNightshiftMessage();
  if (!ask || !canManage) return undefined;
  return {
    id: 'nightshiftAutomationsSuggest',
    label: manageLabel,
    iconType: 'sparkles',
    testId: 'nightshiftAutomationsSuggest',
    onClick: () => ask(MANAGE_AUTOMATIONS_PROMPT),
  };
};

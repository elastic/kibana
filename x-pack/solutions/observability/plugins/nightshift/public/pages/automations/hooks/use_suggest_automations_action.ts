/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { useLocation } from 'react-router-dom';
import type { AppHeaderAction } from '../../../components/app_header';
import { NO_TEAM_VALUE } from '../../../components/ui/team_filter';
import { useOwnershipTeams } from '../../../data/ownership/use_ownership_api';
import { useAskNightshiftMessage } from '../../knowledge/wiki/use_ask_nightshift';
import { buildSuggestAutomationsPrompt } from '../utils/suggest_automations_prompt';

const suggestLabel = i18n.translate('xpack.nightshift.automations.suggest.label', {
  defaultMessage: 'Suggest automations',
});

/**
 * The "Suggest automations" action of the Automations page header: opens the agent with a draft
 * about the teams picked in the Team filter (read from the URL, as the page does). Undefined when
 * there is no agent or the user can't manage automations.
 */
export const useSuggestAutomationsAction = (canManage: boolean): AppHeaderAction | undefined => {
  const { search } = useLocation();
  const ask = useAskNightshiftMessage();
  const slugs = useMemo(
    () => new URLSearchParams(search).getAll('team').filter((s) => s && s !== NO_TEAM_VALUE),
    [search]
  );
  // Names are only needed when a team is picked.
  const { data } = useOwnershipTeams({ enabled: slugs.length > 0 });
  if (!ask || !canManage) return undefined;
  const teams = slugs.map((slug) => ({
    slug,
    name: data?.teams.find((team) => team.slug === slug)?.name ?? slug,
  }));
  return {
    id: 'nightshiftAutomationsSuggest',
    label: suggestLabel,
    iconType: 'sparkles',
    testId: 'nightshiftAutomationsSuggest',
    onClick: () => ask(buildSuggestAutomationsPrompt({ teams })),
  };
};

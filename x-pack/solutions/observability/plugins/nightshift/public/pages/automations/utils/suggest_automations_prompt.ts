/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export interface SuggestAutomationsTeam {
  name: string;
  slug: string;
}

/**
 * The draft the agent opens with to set up automations: for one team, for several, or for the
 * user's teams when none is picked. Kept to a short ask: the Nightshift agent's
 * `nightshift-team-automations` skill knows the steps, and looks the team up by name.
 */
export const buildSuggestAutomationsPrompt = ({
  teams = [],
}: { teams?: SuggestAutomationsTeam[] } = {}): string => {
  if (teams.length === 1) {
    return i18n.translate('xpack.nightshift.automations.teamEmpty.askAgent', {
      defaultMessage: 'Help the {name} team set up automations.',
      values: { name: teams[0].name },
    });
  }
  if (teams.length > 1) {
    return i18n.translate('xpack.nightshift.automations.suggest.askAgentTeams', {
      defaultMessage: 'Help these teams set up automations: {teams}.',
      values: { teams: teams.map(({ name }) => name).join(', ') },
    });
  }
  return i18n.translate('xpack.nightshift.automations.suggest.askAgent', {
    defaultMessage: 'Suggest automations for my teams.',
  });
};

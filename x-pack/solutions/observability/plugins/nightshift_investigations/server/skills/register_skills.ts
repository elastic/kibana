/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup, ToolAvailabilityConfig } from '@kbn/agent-builder-server';
import { gatherContextSkill } from './gather_context_skill';
import { onboardTeamSkill } from './onboard_team_skill';
import { teamAutomationsSkill } from './team_automations_skill';
import { teamDetectionsSkill } from './team_detections_skill';
import { updateWikiSkill } from './update_wiki_skill';

export { GATHER_CONTEXT_SKILL_ID } from './gather_context_skill';
export { ONBOARD_TEAM_SKILL_ID } from './onboard_team_skill';
export { TEAM_AUTOMATIONS_SKILL_ID } from './team_automations_skill';
export { TEAM_DETECTIONS_SKILL_ID } from './team_detections_skill';
export { UPDATE_WIKI_SKILL_ID } from './update_wiki_skill';

export const registerNightshiftSkills = ({
  agentBuilder,
  availability,
}: {
  agentBuilder: AgentBuilderPluginSetup;
  availability: ToolAvailabilityConfig;
}): void => {
  for (const skill of [
    teamAutomationsSkill,
    onboardTeamSkill,
    teamDetectionsSkill,
    updateWikiSkill,
    gatherContextSkill,
  ]) {
    agentBuilder.skills.register({ ...skill, availability });
  }
};

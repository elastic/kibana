/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';
import type { ToolAvailabilityConfig } from '@kbn/agent-builder-server';
import { isAllowedSkillRegistration } from '@kbn/agent-builder-server/allow_lists';
import { AUTOMATIONS_LIST_TOOL_ID } from '../tools/automations_list/tool';
import { AUTOMATIONS_PROPOSE_TOOL_ID } from '../tools/automations_propose/tool';
import { OWNERSHIP_LOOKUP_TOOL_ID } from '../tools/ownership_lookup/tool';
import {
  GATHER_CONTEXT_SKILL_ID,
  ONBOARD_TEAM_SKILL_ID,
  TEAM_AUTOMATIONS_SKILL_ID,
  TEAM_DETECTIONS_SKILL_ID,
  UPDATE_WIKI_SKILL_ID,
  registerNightshiftSkills,
} from './register_skills';
import { onboardTeamSkill } from './onboard_team_skill';

const availability: ToolAvailabilityConfig = {
  cacheMode: 'space',
  handler: jest.fn().mockResolvedValue({ status: 'available' }),
};

describe('registerNightshiftSkills', () => {
  it('registers the skills with the availability, allow-listed and using the lookup tool', async () => {
    const agentBuilder = agentBuilderMocks.createSetup();

    registerNightshiftSkills({ agentBuilder, availability });

    const skills = agentBuilder.skills.register.mock.calls.map(([skill]) => skill);
    expect(skills.map((skill) => skill.id)).toEqual([
      TEAM_AUTOMATIONS_SKILL_ID,
      ONBOARD_TEAM_SKILL_ID,
      TEAM_DETECTIONS_SKILL_ID,
      UPDATE_WIKI_SKILL_ID,
      GATHER_CONTEXT_SKILL_ID,
    ]);
    for (const skill of skills) {
      expect(skill.availability).toBe(availability);
      expect(isAllowedSkillRegistration(skill)).toBe(true);
      expect(skill.description.length).toBeLessThanOrEqual(1024);
      expect(skill.getRegistryTools?.()).toContain(OWNERSHIP_LOOKUP_TOOL_ID);
    }
    expect(skills[0].getRegistryTools?.()).toEqual(
      expect.arrayContaining([AUTOMATIONS_LIST_TOOL_ID, AUTOMATIONS_PROPOSE_TOOL_ID])
    );
  });

  it('onboards a team by searching Elasticsearch, writing a wiki entry and linking to it', () => {
    const onboard = onboardTeamSkill;
    expect(onboard.getRegistryTools?.()).toEqual(
      expect.arrayContaining(['platform.core.search', 'platform.nightshift.wiki.write'])
    );
    expect(onboard.content).toContain(
      '/app/nightshift/knowledge/wiki?teamFilter=<slug>&view=explore&group=service'
    );
    expect(onboard.content).toContain('/app/nightshift/teams?team=<slug>');
  });

  it('makes the agent suggest every service a team owns, not only write them to the wiki', () => {
    expect(onboardTeamSkill.content).toContain('MUST be suggested against the team');
    expect(onboardTeamSkill.content).toContain('field: owner');
    expect(onboardTeamSkill.getRegistryTools?.()).toContain('platform.nightshift.ownership.report');
  });
});

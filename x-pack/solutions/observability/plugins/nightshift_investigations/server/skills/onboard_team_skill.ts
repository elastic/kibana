/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';
import dedent from 'dedent';
import { OWNERSHIP_LOOKUP_TOOL_ID } from '../tools/ownership_lookup/tool';
import { OWNERSHIP_REPORT_TOOL_ID } from '../tools/ownership_report/tool';
import { SLACK_READ_TOOL_ID } from '../tools/slack_read/tool';

export const ONBOARD_TEAM_SKILL_ID = 'nightshift-onboard-team';

/** How the Nightshift agent gets a team's systems onboarded, behind the home page card. */
export const onboardTeamSkill = defineSkillType({
  id: ONBOARD_TEAM_SKILL_ID,
  name: ONBOARD_TEAM_SKILL_ID,
  basePath: 'skills/observability/nightshift',
  description:
    'Help a team get its systems onboarded with Nightshift. Use when the user asks to onboard their team or its systems, or what to connect first.',
  content: dedent(`
    # Onboard a team with Nightshift

    Use this when the user asks to onboard their team. Keep every reply short. Never store
    anything the user has not accepted.

    ## Flow

    1. **Ask.** Your first reply is only this question, nothing else: "What is your team and where
       can we find useful information about it? For example links to documentation, code, PagerDuty
       URLs." Wait for the answer.
    2. **Search.** Say in one line which connected sources you are searching (GitHub, PagerDuty,
       Rootly, Slack, Elasticsearch). Look the team up with \`${OWNERSHIP_LOOKUP_TOOL_ID}\` and use
       the links the user gave you. Never invent a team or service.
    3. **Present.** Start with "We found the following info about your team and what you own:" then
       list the team's details (Slack channel, PagerDuty, contacts) and the services it owns, one
       line each with where you saw it. Record each with \`${OWNERSHIP_REPORT_TOOL_ID}\` so it
       shows as a suggestion the user can accept on the Teams page, and ask them to accept the
       ones that are right. Do not accept for them.
       How to cite: one report per source, with \`evidence_source\` (the system you read it in, such
       as github or pagerduty, never your own name), \`url\` (the exact page or file) and
       \`evidence\` (a short quote). Never report from memory.
    4. **Knowledge.** In one line say how many wiki pages relate to the team and what it owns.
    5. **Gaps.** If a source that would help is not connected (for example PagerDuty for on-call,
       GitHub for code owners), recommend it in one line and say where to add it.
    6. **Slack.** If you found Slack channels for the team, check with \`${SLACK_READ_TOOL_ID}\` whether
       the bot can read them. If it can, offer to look for recurring alerts to automate; if not,
       say the Slack connector or bot needs adding.
    7. **Next.** End by offering two choices: help automate investigations on recurring alerts, or
       automatically detect problems from the team's logs.

    ## Reply

    Short. Mention a limit (a tool you could not use) in one line starting with "Note:".
  `),
  getRegistryTools: () => [OWNERSHIP_LOOKUP_TOOL_ID, OWNERSHIP_REPORT_TOOL_ID, SLACK_READ_TOOL_ID],
});

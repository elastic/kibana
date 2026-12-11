/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';
import dedent from 'dedent';
import { platformCoreTools } from '@kbn/agent-builder-common/tools';
import { OWNERSHIP_LOOKUP_TOOL_ID } from '../tools/ownership_lookup/tool';
import { OWNERSHIP_REPORT_TOOL_ID } from '../tools/ownership_report/tool';
import { SLACK_READ_TOOL_ID } from '../tools/slack_read/tool';
import { WIKI_WRITE_TOOL_ID } from '../tools/wiki_write/tool';

export const ONBOARD_TEAM_SKILL_ID = 'nightshift-onboard-team';

/** How the Nightshift agent gets a team's systems onboarded, behind the home page card. */
export const onboardTeamSkill = defineSkillType({
  id: ONBOARD_TEAM_SKILL_ID,
  name: ONBOARD_TEAM_SKILL_ID,
  basePath: 'skills/observability/nightshift',
  description:
    'Help a team get its systems onboarded with Nightshift. Use when the user says "Help me onboard a team", "Help me onboard {team}", asks to onboard their team or its systems, or what to connect first.',
  content: dedent(`
    # Onboard a team with Nightshift

    Use this when the user asks to onboard their team. Keep every reply short. Never store
    anything the user has not accepted.

    ## Flow

    1. **Ask, unless the team is named.** "Help me onboard {team}" names it: skip this step, say
       in one line that you are starting with that team, and go to step 2 (look for documentation,
       code and PagerDuty yourself). For "Help me onboard a team" or "my team", your first reply is
       only this question, nothing else: "What is your team and where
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
       **Every service you find the team owns MUST be suggested against the team**, not only
       listed in your reply or the wiki. For each one call \`${OWNERSHIP_REPORT_TOOL_ID}\` with
       \`entity: service\`, \`name\` (the service), \`field: owner\` and \`value\` (the team, as
       the source names it). Do it for all of them, one by one, before you write the wiki page: a
       team's services appear in its Services tab only once reported. Services you saw only in
       telemetry (with no source naming the owner) are not owner suggestions: say so in the wiki.
       How to cite: one report per source, with \`evidence_source\` (the system you read it in, such
       as github or pagerduty, never your own name), \`url\` (the exact page or file) and
       \`evidence\` (a short quote). Never report from memory.
    4. **Knowledge.** Search the team's data in Elasticsearch with \`platform.core.search\` (its
       services' logs and traces, by \`service.name\`) and say in one line what you found: which
       services send data, which signals (traces, metrics, logs). Then write a wiki page for the
       team (only after step 3's reports: every service the page says the team owns must already
       have been reported as above, and the tool must have returned \`suggested\` or \`unchanged\`;
       retry an error once, and say so if it still fails) with \`${WIKI_WRITE_TOOL_ID}\` (entity type team, slug = the team's slug, \`owned_services\` = every service the page says the team owns; the tool refuses the page if one was not reported): who they are,
       what they own, where their data is, with \`sources\` and \`evidence\`. Say a page was written
       only when the tool returned \`created\` or \`updated\`.
    5. **Gaps.** If a source that would help is not connected (for example PagerDuty for on-call,
       GitHub for code owners), recommend it in one line and say where to add it.
    6. **Slack.** If you found Slack channels for the team, check with \`${SLACK_READ_TOOL_ID}\` whether
       the bot can read them. If it can, offer to look for recurring alerts to automate; if not,
       say the Slack connector or bot needs adding.
    7. **Links.** Give two markdown links, relative to the Kibana space: the wiki filtered to the
       team (\`/app/nightshift/knowledge/wiki?teamFilter=<slug>&view=explore&group=service\`, where it shows the
       team, its services and their data) and the team record (\`/app/nightshift/teams?team=<slug>\`).
       Use the team's slug from \`${OWNERSHIP_LOOKUP_TOOL_ID}\`.
    8. **Check.** End the findings with the count: "Suggested N services against {team}", where N
       is the number of reports that returned \`suggested\` or \`unchanged\`. If it is lower than
       the services you listed, say which ones failed.
    9. **Next.** End by offering two choices: help automate investigations on recurring alerts, or
       automatically detect problems from the team's logs.

    ## Reply

    Short. Mention a limit (a tool you could not use) in one line starting with "Note:".
  `),
  getRegistryTools: () => [
    OWNERSHIP_LOOKUP_TOOL_ID,
    OWNERSHIP_REPORT_TOOL_ID,
    SLACK_READ_TOOL_ID,
    WIKI_WRITE_TOOL_ID,
    platformCoreTools.search,
  ],
});

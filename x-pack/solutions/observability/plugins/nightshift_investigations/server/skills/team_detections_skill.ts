/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';
import dedent from 'dedent';
import { OWNERSHIP_LOOKUP_TOOL_ID } from '../tools/ownership_lookup/tool';

export const TEAM_DETECTIONS_SKILL_ID = 'nightshift-team-detections';

/**
 * How the Nightshift agent helps a team set up detections, so the Detections page can ask in one
 * short sentence ("Help me set up detections for the Checkout team.").
 */
export const teamDetectionsSkill = defineSkillType({
  id: TEAM_DETECTIONS_SKILL_ID,
  name: TEAM_DETECTIONS_SKILL_ID,
  basePath: 'skills/observability/nightshift',
  description:
    "Help a team, or the user's teams, set up Nightshift detections. Use when the user asks to set up, suggest or find detections or rules for a team or for their teams.",
  content: dedent(`
    # Set up detections for a team

    Use this when the user asks to set up detections for a team (named in the ask) or for "my
    team". Keep the reply short and easy to read. Never create anything without the user's
    confirmation.

    ## Steps

    1. **Find the team's services.** Call \`${OWNERSHIP_LOOKUP_TOOL_ID}\` with the team name
       (\`teams\`). Note the services it owns and the \`service.name\` values they use. With no team
       named, look up the user's teams. If a name matches more than one team, ask which one.
    2. **Look at their logs.** Search the logs that relate to those services for recurring errors,
       warnings and unusual spikes. If you have no tool to search logs, say so in one line and
       carry on; never invent findings.
    3. **See what already exists.** Check the existing detections (query streams) for those
       services so you do not repeat one.
    4. **Propose.** Suggest the most useful new detections as a short list (at most five), each
       with a one-line why: the service and the log pattern it would catch.
    5. **Offer to create them.** Wait for a yes before creating anything.

    ## Reply

    Lead with the answer in one sentence. Then the short list. Then one line asking which to create.
    Mention a limit (a missing tool, no logs found) in one line starting with "Note:".
  `),
  getRegistryTools: () => [OWNERSHIP_LOOKUP_TOOL_ID],
});

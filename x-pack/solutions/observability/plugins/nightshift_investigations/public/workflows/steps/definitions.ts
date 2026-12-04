/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createPublicStepDefinition,
  type PublicStepDefinition,
} from '@kbn/workflows-extensions/public';
import { classifyOnlineEvalsRoundStepCommonDefinition } from '../../../common/workflows/steps/classify_online_evals_round';
import { composeHydrateNotificationsStepCommonDefinition } from '../../../common/workflows/steps/compose_hydrate_notifications';
import { decisionTreeHydrateStepCommonDefinition } from '../../../common/workflows/steps/decision_tree_hydrate';
import { decisionTreePrepareStepCommonDefinition } from '../../../common/workflows/steps/decision_tree_prepare';
import { decisionTreeReinforceStepCommonDefinition } from '../../../common/workflows/steps/decision_tree_reinforce';
import { ensureInvestigationAgentStepCommonDefinition } from '../../../common/workflows/steps/ensure_investigation_agent';
import { followUpRecoveredAlertStepCommonDefinition } from '../../../common/workflows/steps/follow_up_recovered_alert';
import { handleInvestigationFailureStepCommonDefinition } from '../../../common/workflows/steps/handle_investigation_failure';
import { memoryMaterializeToSandboxStepCommonDefinition } from '../../../common/workflows/steps/memory_materialize_to_sandbox';
import { memoryOptimizeStepCommonDefinition } from '../../../common/workflows/steps/memory_optimize';
import { obtainSandboxStepCommonDefinition } from '../../../common/workflows/steps/obtain_sandbox';
import { renderSlackMessageStepCommonDefinition } from '../../../common/workflows/steps/render_slack_message';
import { resolveModelStepCommonDefinition } from '../../../common/workflows/steps/resolve_model';
import { scoreMemoryOnlineEvalsStepCommonDefinition } from '../../../common/workflows/steps/score_memory_online_evals';
import { scoreOnlineEvalsRoundStepCommonDefinition } from '../../../common/workflows/steps/score_online_evals_round';
import { sendNotificationsStepCommonDefinition } from '../../../common/workflows/steps/send_notifications';
import { sweepInvestigationFailuresStepCommonDefinition } from '../../../common/workflows/steps/sweep_investigation_failures';
import { wikiHydrateStepCommonDefinition } from '../../../common/workflows/steps/wiki_hydrate';
import { wikiOptimizeStepCommonDefinition } from '../../../common/workflows/steps/wiki_optimize';
import { triggerInvestigationPublicStepDefinition } from './trigger_investigation';

/** Every Nightshift investigations workflow step, as the server registers them. */
export const investigationsStepDefinitions: readonly PublicStepDefinition[] = [
  triggerInvestigationPublicStepDefinition,
  createPublicStepDefinition(followUpRecoveredAlertStepCommonDefinition),
  createPublicStepDefinition(ensureInvestigationAgentStepCommonDefinition),
  createPublicStepDefinition(resolveModelStepCommonDefinition),
  createPublicStepDefinition(sendNotificationsStepCommonDefinition),
  createPublicStepDefinition(renderSlackMessageStepCommonDefinition),
  createPublicStepDefinition(handleInvestigationFailureStepCommonDefinition),
  createPublicStepDefinition(sweepInvestigationFailuresStepCommonDefinition),
  createPublicStepDefinition(obtainSandboxStepCommonDefinition),
  createPublicStepDefinition(wikiHydrateStepCommonDefinition),
  createPublicStepDefinition(memoryMaterializeToSandboxStepCommonDefinition),
  createPublicStepDefinition(decisionTreeHydrateStepCommonDefinition),
  createPublicStepDefinition(composeHydrateNotificationsStepCommonDefinition),
  createPublicStepDefinition(wikiOptimizeStepCommonDefinition),
  createPublicStepDefinition(memoryOptimizeStepCommonDefinition),
  createPublicStepDefinition(decisionTreePrepareStepCommonDefinition),
  createPublicStepDefinition(decisionTreeReinforceStepCommonDefinition),
  createPublicStepDefinition(classifyOnlineEvalsRoundStepCommonDefinition),
  createPublicStepDefinition(scoreOnlineEvalsRoundStepCommonDefinition),
  createPublicStepDefinition(scoreMemoryOnlineEvalsStepCommonDefinition),
];

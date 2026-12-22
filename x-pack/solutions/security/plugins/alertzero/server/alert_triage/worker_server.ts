/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID } from '@kbn/alertzero-common';
import type { AlertZeroFeatureFlag } from '../feature_flags';
import type { WorkerServerDefinition } from '../workers/types';
import {
  getTriageHeadroomStepDefinition,
  getTriageLoadAlertsStepDefinition,
  getTriagePlanSweepStepDefinition,
  getTriageRetagProposalAlertsStepDefinition,
  getTriageTagPatternKeysStepDefinition,
} from '../step_types/alert_triage/alert_triage_steps';
import {
  getTriageGroupFpCandidatesStepDefinition,
  getTriageJoinProposalStepDefinition,
  type GroupProposalsStepDependencies,
} from '../step_types/alert_triage/group_proposals_step';
import { getTriageMatchFpDecisionsStepDefinition } from '../step_types/alert_triage/match_fp_decisions_step';
import { getTriageRevokeFpDecisionStepDefinition } from '../step_types/alert_triage/revoke_fp_decision_step';
import { getTriageStoreFpDecisionsStepDefinition } from '../step_types/alert_triage/store_fp_decisions_step';
import type { DecisionAutoCloseMode } from './constants';

/** Turns Alert Triage grouping off: every batch then mints its own proposal. */
export const TRIAGE_GROUPING_KILL_SWITCH: AlertZeroFeatureFlag<boolean> = {
  key: 'alertzero.triageGrouping',
  fallback: true,
};

export const alertTriageServerDefinition: WorkerServerDefinition = {
  workerId: SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
  featureFlags: [TRIAGE_GROUPING_KILL_SWITCH],
  getStepDefinitions: (context) => {
    const { getConversations, getProposalsPlugin, getTaskManager, getWorkflowsManagement, logger } =
      context;
    const groupingDeps: GroupProposalsStepDependencies = {
      getProposalsPlugin,
      getWorkflowsManagement,
      getConversations,
      isGroupingEnabled: async () => context.getFeatureFlag(TRIAGE_GROUPING_KILL_SWITCH),
      logger,
    };
    const decisionDeps = {
      isContextEngineEnabled: context.isContextEngineEnabled,
      // Decisions are paused: no flag or setting turns them on, so a deployment cannot start
      // storing, tagging or closing alerts by decision. Restore a flag here to bring them back.
      getMode: async (): Promise<DecisionAutoCloseMode> => 'off',
    };
    const requireWorkflowsManagement = () => {
      const management = getWorkflowsManagement();
      if (!management) {
        throw new Error('Workflows management is not available');
      }
      return management;
    };
    return [
      getTriageHeadroomStepDefinition({ getTaskManager }),
      getTriagePlanSweepStepDefinition(),
      getTriageLoadAlertsStepDefinition({ getWorkflowsManagement: requireWorkflowsManagement }),
      getTriageTagPatternKeysStepDefinition(),
      getTriageRetagProposalAlertsStepDefinition(),
      getTriageGroupFpCandidatesStepDefinition(groupingDeps),
      getTriageJoinProposalStepDefinition(groupingDeps),
      getTriageStoreFpDecisionsStepDefinition(decisionDeps),
      getTriageMatchFpDecisionsStepDefinition(decisionDeps),
      getTriageRevokeFpDecisionStepDefinition(),
    ];
  },
};

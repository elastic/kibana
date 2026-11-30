/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  NightshiftServiceAccountIds,
  NightshiftServiceAccountKind,
} from '@kbn/nightshift-shared';

/** The body of `POST /internal/nightshift/investigations/service_account/_enable`. */
export interface EnableInvestigatorServiceAccountBody {
  serviceAccountIds: NightshiftServiceAccountIds;
}

/** One of the Nightshift service accounts, the role it holds, and its id in this space. */
export interface NightshiftServiceAccountInfo {
  kind: NightshiftServiceAccountKind;
  name: string;
  /** Null while the space is not set up. */
  id: string | null;
  role: string;
}

/** A workflow a space binds to the agent account, as installed. */
export interface NightshiftBoundWorkflowStatus {
  /** Document id in the space. */
  workflowId: string;
  installed: boolean;
  enabled: boolean | null;
  /** The account its `settings.run_as` names, or null when it names none. */
  runAs: string | null;
  /** Whether `runAs` is the space's agent account. */
  bound: boolean;
  /**
   * False when the workflow failed validation, for example the Slack thread workflow on a
   * deployment without the Slack trigger. Such a workflow cannot run until it validates.
   */
  valid: boolean | null;
}

/**
 * The space's investigation failure sweep, which reports failed, timed-out and stopped
 * investigation runs to Slack on a five-minute schedule.
 */
export interface NightshiftFailureSweepStatus {
  /** Document id in the space. */
  workflowId: string;
  installed: boolean;
  enabled: boolean | null;
  /** When its latest production run started, or null when none was found. */
  lastRunAt: string | null;
  lastRunStatus: string | null;
  /**
   * Whether it is installed, enabled, and either started a run recently or was changed recently
   * enough that its first run may still be due. A schedule that was never created reads as
   * enabled, so recent runs are the only sign that it runs.
   */
  healthy: boolean;
}

/**
 * An automation `_enable` could not bind to the automations account. It keeps running as the user
 * who created it until it is saved again, or until setup runs again.
 */
export interface NightshiftUnboundAutomation {
  /** Saved object id of the automation. */
  id: string;
  /** Its name, when the saved object has one. */
  name?: string;
  /** Why binding it failed. */
  error: string;
}

/**
 * Whether Nightshift is set up in a space. A space is set up once its investigation entry point
 * is installed, enabled and bound to the Nightshift agent service account.
 */
export interface InvestigatorServiceAccountStatus {
  serviceAccountsEnabled: boolean;
  /**
   * Whether the caller holds `manage_security`, which writing any workflow bound to a service
   * account requires: setting the space up, and creating, changing or deleting automations.
   */
  canModifyBoundWorkflows: boolean;
  /** The agent account investigations run as in this space, or null while it is not set up. */
  serviceAccountId: string | null;
  /** The built-in role the agent account holds. */
  role: string;
  /** The entry point. */
  workflowId: string;
  installed: boolean;
  enabled: boolean | null;
  /** Whether the entry point is bound to the agent account. */
  bound: boolean;
  /** Every Nightshift service account, with its role. */
  serviceAccounts: NightshiftServiceAccountInfo[];
  /** Every workflow `_enable` binds in the space, entry point included. */
  boundWorkflows: NightshiftBoundWorkflowStatus[];
  failureSweep: NightshiftFailureSweepStatus;
  /**
   * Automations the setup could not bind, which still run as their author. Only `_enable` reports
   * them, for the run that tried: reads of the status do not re-check every automation.
   */
  unboundAutomations?: NightshiftUnboundAutomation[];
}

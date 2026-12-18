/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SUB_FEATURE, ACTION_TYPE_SOURCES } from '@kbn/actions-types';
import type { LicenseType } from '@kbn/licensing-types';
import type { TaskErrorSource } from '@kbn/task-manager-plugin/common';
import type { ConnectorSpecSummary } from './connector_spec';

export type SubFeature = keyof typeof SUB_FEATURE;
export type ActionTypeSource = keyof typeof ACTION_TYPE_SOURCES;

export interface PublicValidatorType {
  schema: {
    parse(value: unknown): unknown;
  };
}
export interface ActionType {
  id: string;
  name: string;
  enabled: boolean;
  enabledInConfig: boolean;
  enabledInLicense: boolean;
  minimumLicenseRequired: LicenseType;
  supportedFeatureIds: string[];
  isSystemActionType: boolean;
  source?: ActionTypeSource;
  subFeature?: SubFeature;
  isDeprecated: boolean;
  allowMultipleSystemActions?: boolean;
  validate?: {
    params: PublicValidatorType;
  };
  description?: string;
  isExperimental?: boolean;
  isTestable?: boolean;
  /** Only on spec-backed types. */
  specSummary?: ConnectorSpecSummary;
}

export enum InvalidEmailReason {
  invalid = 'invalid',
  notAllowed = 'notAllowed',
}

export interface ValidatedEmail {
  address: string;
  valid: boolean;
  reason?: InvalidEmailReason;
}

// the result returned from an action type executor function
const ActionTypeExecutorResultStatusValues = ['ok', 'error'] as const;
type ActionTypeExecutorResultStatus = (typeof ActionTypeExecutorResultStatusValues)[number];

/**
 * Why a connector's action failed: the vendor rejected the request, the vendor failed, the
 * vendor couldn't be reached, Kibana's own egress policy refused the call, the user has to fix
 * their credentials or configuration, or the connector's own code threw. Reported as telemetry so a bug in a connector can be told apart from a user,
 * configuration or vendor problem.
 */
export type ConnectorExecuteFailureClass =
  | 'vendor_4xx'
  | 'vendor_5xx'
  | 'network'
  | 'denied'
  | 'user'
  | 'handler';

/** What the executor knows about a failed action, reported as telemetry and never returned to callers. */
export interface ConnectorExecuteFailure {
  class: ConnectorExecuteFailureClass;
  /** The HTTP status the vendor answered with, over whichever transport the connector used. */
  statusCode?: number;
  /** The thrown error's name. Separate from the public `errorName`, which callers branch on. */
  errorName?: string;
}

export interface ActionTypeExecutorResult<Data> {
  actionId: string;
  status: ActionTypeExecutorResultStatus;
  message?: string;
  serviceMessage?: string;
  data?: Data;
  retry?: null | boolean | Date;
  errorSource?: TaskErrorSource;
  errorName?: string;
  errorMeta?: Record<string, unknown>;
}

/**
 * What the executor returns internally. `failure` is read by the action executor to
 * label telemetry and are stripped before the result reaches any caller, so they stay out of
 * the `_execute` response and out of the contract Agent Builder and Workflows consume.
 */
export type ActionTypeExecutorRawResult<Data> = ActionTypeExecutorResult<Data> & {
  error?: Error;
  failure?: ConnectorExecuteFailure;
};

export function isActionTypeExecutorResult(
  result: unknown
): result is ActionTypeExecutorResult<unknown> {
  const unsafeResult = result as ActionTypeExecutorResult<unknown>;
  return (
    unsafeResult &&
    typeof unsafeResult?.actionId === 'string' &&
    ActionTypeExecutorResultStatusValues.includes(unsafeResult?.status)
  );
}

export interface ActionsPublicConfigType {
  allowedEmailDomains: string[];
}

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
  /** Exact spec version that ran, set for versioned spec-backed connectors. Internal, not part of the HTTP response. */
  specVersion?: string;
}

export type ActionTypeExecutorRawResult<Data> = ActionTypeExecutorResult<Data> & {
  error?: Error;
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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CLOUD_CONNECTOR_IAC_REQUEST_KEYS,
  type CloudConnectorIacState,
} from '../../../common/types/models/cloud_connector';

import { sendUpdateCloudConnector, sendVerifyCloudConnectorIacKey } from './cloud_connector';

const pendingByPolicyName = new Map<string, CloudConnectorIacState>();

/**
 * Lets a save flow hear about a failed post-save write of the connector's template details.
 * When the package-policy wizard creates a Federated Identity, the rendered template's digest and
 * blueprint are held per policy and written to the connector only after the policy save succeeds
 * (see persistPendingCloudConnectorIac). The request helpers that perform that write are plain
 * functions with no access to notifications, so the wizard's save hooks inject this callback to
 * show a warning toast; the payload is kept and retried on the next save of the same policy.
 * Callers that do not care (onboarding, tests) omit it.
 */
export interface CloudConnectorIacPersistOptions {
  /**
   * Called when the policy saved but its cloud connector could not record the template
   * details; the payload is kept so the next save of the same policy retries.
   */
  onIacPersistError?: (error: Error) => void;
}

export const hasPendingIacConfirm = (iac: CloudConnectorIacState | undefined): boolean =>
  Boolean(iac && CLOUD_CONNECTOR_IAC_REQUEST_KEYS.some((key) => iac[key] !== undefined));

/**
 * Holds confirm-time IaC for a package policy until it is saved, then
 * written onto that policy's cloud connector SO.
 */
export const setPendingCloudConnectorIac = (
  policyName: string,
  iac?: CloudConnectorIacState
): void => {
  if (!policyName) {
    return;
  }
  if (!iac) {
    pendingByPolicyName.delete(policyName);
    return;
  }
  pendingByPolicyName.set(policyName, iac);
};

export const takePendingCloudConnectorIac = (
  policyName?: string
): CloudConnectorIacState | undefined => {
  if (!policyName) {
    return undefined;
  }
  const value = pendingByPolicyName.get(policyName);
  pendingByPolicyName.delete(policyName);
  return value;
};

const toError = (thrown: unknown): Error =>
  thrown instanceof Error ? thrown : new Error(String(thrown));

/**
 * Template details from a stack update launched for an existing identity, with the identity and
 * integrations key (see getIdentityFederationIntegrations) the template was rendered for.
 */
export interface GuardedCloudConnectorIac {
  iac: CloudConnectorIacState;
  expected: { cloudConnectorId: string; integrationsKey: string };
}

/** Writes `iac` to the connector; returns the failure, or undefined when the write succeeded. */
const writeCloudConnectorIac = async (
  cloudConnectorId: string,
  iac: CloudConnectorIacState
): Promise<Error | undefined> => {
  try {
    const { error } = await sendUpdateCloudConnector(cloudConnectorId, iac);
    return error ?? undefined;
  } catch (thrown) {
    return toError(thrown);
  }
};

// Called exactly once, outside the write's try/catch; a throwing handler must not escape and fail
// the already-successful save either. The toast is best-effort; nothing else can be done here.
const reportWriteFailure = (failure: Error, onError?: (error: Error) => void): void => {
  try {
    onError?.(failure);
  } catch {
    // Swallowed, see above.
  }
};

/**
 * Writes template details to the saved policy's cloud connector after the policy saved. A failed
 * write is reported through `onError` and never fails the save.
 *
 * Without `guarded`, writes the IaC held for `policyName` (setPendingCloudConnectorIac) and keeps
 * it on failure so the next save of the policy retries.
 *
 * With `guarded`, writes that payload only when the saved policy has the identity and integrations
 * key it was launched for, then re-checks the identity without waiting. A failed guarded write is
 * dropped: a retry on a later save could land on an identity or input set the policy no longer
 * has, and the daily upgrade check reconciles the identity.
 */
export const persistPendingCloudConnectorIac = async ({
  policyName,
  cloudConnectorId,
  integrationsKey,
  guarded,
  onError,
}: {
  policyName?: string;
  cloudConnectorId?: string | null;
  /** The saved policy's integrations key; compared with `guarded.expected`. */
  integrationsKey?: string;
  guarded?: GuardedCloudConnectorIac;
  onError?: (error: Error) => void;
}): Promise<void> => {
  if (guarded) {
    const { iac, expected } = guarded;
    if (
      !cloudConnectorId ||
      expected.cloudConnectorId !== cloudConnectorId ||
      expected.integrationsKey !== integrationsKey
    ) {
      return;
    }
    const failure = await writeCloudConnectorIac(cloudConnectorId, iac);
    if (failure) {
      reportWriteFailure(failure, onError);
      return;
    }
    // With the new key stored the check answers `matches` and the server records `up_to_date`.
    sendVerifyCloudConnectorIacKey(cloudConnectorId, {}).catch(() => undefined);
    return;
  }
  if (!cloudConnectorId || !policyName) {
    return;
  }
  const iac = pendingByPolicyName.get(policyName);
  if (!iac || !hasPendingIacConfirm(iac)) {
    return;
  }
  // Policy save already succeeded; a failed IAC write must not fail the save.
  // Keep the pending payload so a later save can retry, and tell the caller
  // so the user learns the identity is missing its template details.
  const failure = await writeCloudConnectorIac(cloudConnectorId, iac);
  if (failure) {
    reportWriteFailure(failure, onError);
    return;
  }
  if (pendingByPolicyName.get(policyName) === iac) {
    pendingByPolicyName.delete(policyName);
  }
};

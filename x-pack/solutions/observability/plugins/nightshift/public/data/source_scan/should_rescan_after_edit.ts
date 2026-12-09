/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SourceScanStatus } from '@kbn/nightshift-investigations-plugin/common';

/** Scan states after which a fixed key deserves another go: nothing useful was scanned. */
const RETRYABLE_STATES: ReadonlyArray<SourceScanStatus['state']> = [
  'failed',
  'interrupted',
  'stopped',
];

/**
 * Whether saving an edited connector starts a scan. Only when its credentials changed and its
 * latest scan did not get anywhere (failed, interrupted, stopped, or there is none). A finished
 * scan is left alone (Rescan is offered) and a running one is already working.
 */
export const shouldRescanAfterEdit = ({
  changedCredentials,
  latestScan,
}: {
  changedCredentials: boolean;
  latestScan: Pick<SourceScanStatus, 'state'> | null | undefined;
}): boolean => changedCredentials && (!latestScan || RETRYABLE_STATES.includes(latestScan.state));

/** Config keys that decide where and how the connector signs in. */
const CREDENTIAL_CONFIG_KEY = /auth|url|host|header|region|domain|token|key/i;

const hasValue = (value: unknown): boolean =>
  typeof value === 'string'
    ? value.length > 0
    : typeof value === 'object' && value !== null
      ? Object.values(value).some(hasValue)
      : value !== undefined && value !== null;

/**
 * Whether an edit changed how the connector signs in. The update response never carries secrets,
 * so the caller reports whether the save sent any (the edit form sends the values typed into its
 * secret fields); a changed sign-in setting in the config counts too. A name change does not.
 */
export const credentialsChanged = ({
  submittedSecrets,
  before,
  after,
}: {
  submittedSecrets: unknown;
  before: Record<string, unknown> | undefined;
  after: Record<string, unknown> | undefined;
}): boolean => {
  if (hasValue(submittedSecrets)) return true;
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return [...keys].some(
    (key) =>
      CREDENTIAL_CONFIG_KEY.test(key) &&
      JSON.stringify(before?.[key] ?? null) !== JSON.stringify(after?.[key] ?? null)
  );
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERTZERO_ENABLED_SETTING_ID } from '@kbn/alertzero-common';
import type { KbnClient } from '@kbn/kbn-client';
import type { ToolingLog } from '@kbn/tooling-log';
import { spacePath } from '../../kibana_api';
import { huntWatchSpaceId } from './space';

const settingsUrl = () => spacePath(huntWatchSpaceId(), '/internal/kibana/settings');
const HEADERS = { 'x-elastic-internal-origin': 'Kibana', 'kbn-xsrf': 'true' };

/** What `ensureAlertZeroEnabled` changed; `restoreAlertZeroSetting` puts it back. */
export interface AlertZeroSettingPriorState {
  /** Set only when setup wrote the setting: the previous user value, `null` when it had none. */
  previous?: boolean | null;
}

const writeSetting = async (kbnClient: KbnClient, value: boolean | null): Promise<void> => {
  await kbnClient.request({
    path: settingsUrl(),
    method: 'POST',
    headers: HEADERS,
    body: { changes: { [ALERTZERO_ENABLED_SETTING_ID]: value } },
  });
};

/**
 * Turns AlertZero on in the suite's space. The setting is off by default, and
 * every `/internal/alertzero/*` route answers 404 while it is off
 * (alertzero `withAlertZeroEnabled`), on stateful and serverless alike.
 */
export const ensureAlertZeroEnabled = async (
  kbnClient: KbnClient,
  log: ToolingLog
): Promise<AlertZeroSettingPriorState> => {
  const { data } = await kbnClient.request<{
    settings: Record<string, { userValue?: boolean | null }>;
  }>({ path: settingsUrl(), method: 'GET', headers: HEADERS });
  const previous = data.settings[ALERTZERO_ENABLED_SETTING_ID]?.userValue ?? null;
  if (previous === true) return {};

  await writeSetting(kbnClient, true);
  log.info(`[hunt-watch] space ${huntWatchSpaceId()}: turned on ${ALERTZERO_ENABLED_SETTING_ID}`);
  return { previous };
};

/** Logs instead of throwing, so teardown cannot mask the sweep's own error. */
export const restoreAlertZeroSetting = async (
  kbnClient: KbnClient,
  log: ToolingLog,
  prior: AlertZeroSettingPriorState
): Promise<void> => {
  if (prior.previous === undefined) return;
  try {
    await writeSetting(kbnClient, prior.previous);
  } catch (e) {
    log.warning(
      `[hunt-watch] could not restore ${ALERTZERO_ENABLED_SETTING_ID} in space ${huntWatchSpaceId()}: ${String(
        e
      )}`
    );
  }
};

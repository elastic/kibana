/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaSettingStatus } from '../../config/kibana_dev_config';
import {
  checkKibanaDevConfig,
  formatKibanaSettings,
  getKibanaDevConfigPath,
} from '../../config/kibana_dev_config';
import type { PlatformContext } from '../platform';
import type { CheckResult } from '../platform';
import { getEncryptionKeyDir } from '../platform';

/**
 * Compares `config/kibana.dev.yml` with what the local deployment needs. The CLI never
 * edits that file; it prints what to add.
 */
export const checkKibanaConfig = (context: PlatformContext): CheckResult => {
  const { settings } = context;
  return describeKibanaSettings(
    checkKibanaDevConfig(settings, getEncryptionKeyDir(context)),
    getKibanaDevConfigPath(settings)
  );
};

/**
 * What the report says about the settings: missing ones are an error with the lines to add,
 * and a setting that holds its alternative value, such as the recording proxy, is a warning
 * that says what that means.
 */
export const describeKibanaSettings = (
  statuses: KibanaSettingStatus[],
  configPath: string
): CheckResult => {
  const label = 'Kibana settings in config/kibana.dev.yml';
  const unsatisfied = statuses.filter(({ satisfied }) => !satisfied);

  if (unsatisfied.length === 0) {
    const notes = statuses.flatMap(({ alternativeNote }) => alternativeNote ?? []);
    if (notes.length > 0) {
      return {
        state: 'warning',
        label: 'Kibana publishes through the recording proxy',
        detail: configPath,
        fix: notes.join('\n'),
      };
    }
    return { state: 'ok', label, detail: configPath };
  }
  return {
    state: 'missing',
    label,
    detail: unsatisfied
      .map(
        ({ key, reason, actual }) =>
          `${key}: ${reason}${actual === undefined ? '' : ` (currently ${JSON.stringify(actual)})`}`
      )
      .join('\n'),
    fix: `add to ${configPath} and restart Kibana:\n${formatKibanaSettings(unsatisfied)}`,
  };
};

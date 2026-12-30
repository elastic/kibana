/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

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
  const configPath = getKibanaDevConfigPath(settings);
  const label = 'Kibana settings in config/kibana.dev.yml';
  const statuses = checkKibanaDevConfig(settings, getEncryptionKeyDir(context));
  const unsatisfied = statuses.filter(({ satisfied }) => !satisfied);

  if (unsatisfied.length === 0) {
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

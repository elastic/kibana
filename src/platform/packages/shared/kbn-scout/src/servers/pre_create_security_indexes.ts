/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ToolingLog } from '@kbn/tooling-log';
import { createSamlSessionManager, ScoutLogger } from '../common';
import type { Config } from './configs';

const ES_SECURITY_ENABLED_ARG_PREFIX = 'xpack.security.enabled=';

// Elasticsearch uses the last value when an argument is set more than once.
const isEsSecurityDisabled = (config: Config): boolean => {
  const esServerArgs: string[] = config.get('esTestCluster.serverArgs', []);
  const securityEnabledArg = esServerArgs.findLast((arg) =>
    arg.startsWith(ES_SECURITY_ENABLED_ARG_PREFIX)
  );
  return securityEnabledArg === `${ES_SECURITY_ENABLED_ARG_PREFIX}false`;
};

/**
 * Pre-creates Elasticsearch Security indexes (.security-tokens, .security-profile)
 * by performing SAML authentication. This prevents race conditions when parallel tests
 * perform their first SAML authentication, as the security indexes will already exist.
 * Skipped when Elasticsearch runs with security disabled: there is no SAML realm and no
 * Security index to create.
 *
 * @param config - The server configuration containing Scout test config
 * @param log - Logger instance for logging operations
 */
export async function preCreateSecurityIndexesViaSamlAuth(
  config: Config,
  log: ToolingLog
): Promise<void> {
  if (isEsSecurityDisabled(config)) {
    log.debug('Elasticsearch security is disabled, skipping pre-creation of Security indexes');
    return;
  }

  const session = createSamlSessionManager(
    config.getScoutTestConfig(),
    new ScoutLogger('pre-create-security-indexes', 'info')
  );
  await session.getInteractiveUserSessionCookieWithRoleScope('admin');
  log.debug('Successfully pre-created Elasticsearch Security indexes');
}

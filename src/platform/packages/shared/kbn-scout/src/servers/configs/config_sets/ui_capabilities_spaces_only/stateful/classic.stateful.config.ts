/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutServerConfig } from '../../../../../types';
import { SAML_IDP_PLUGIN_PATH } from '../../../constants';
import { servers as uiCapabilitiesConfig } from '../../ui_capabilities/stateful/classic.stateful.config';

// Must be dropped when ES runs with security disabled: the mock-IdP realm won't exist.
const isKibanaSamlSecurityArg = (arg: string) =>
  arg.startsWith('--xpack.security.authc.providers=') ||
  arg.startsWith('--xpack.security.authc.selector.enabled=') ||
  arg === `--plugin-path=${SAML_IDP_PLUGIN_PATH}`;

/**
 * The UI capabilities test plugins on a cluster with a basic license and Elasticsearch security
 * disabled, to test how spaces alone affect UI capabilities. There is no SAML realm, so suites on
 * this set can't use `requestAuth`, `samlAuth` or `browserAuth`.
 */
export const servers: ScoutServerConfig = {
  ...uiCapabilitiesConfig,
  // There is no SAML realm to log in to after startup, so Scout must not try to.
  skipSecurityIndexPreCreation: true,
  esTestCluster: {
    ...uiCapabilitiesConfig.esTestCluster,
    license: 'basic',
    // The default roles.yml and SAML realm only make sense with Elasticsearch security enabled.
    files: [],
    serverArgs: [
      ...uiCapabilitiesConfig.esTestCluster.serverArgs.filter(
        (arg) => !arg.startsWith('xpack.security.')
      ),
      'xpack.license.self_generated.type=basic',
      'xpack.security.enabled=false',
    ],
  },
  kbnTestServer: {
    ...uiCapabilitiesConfig.kbnTestServer,
    serverArgs: uiCapabilitiesConfig.kbnTestServer.serverArgs.filter(
      (arg) => !isKibanaSamlSecurityArg(arg)
    ),
  },
};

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
import { defaultConfig } from '../../default/stateful/base.config';

// The default set hides the warning. Drop the setting so that Kibana uses its default (`true`).
const isInsecureClusterWarningArg = (arg: string) =>
  arg.startsWith('--security.showInsecureClusterWarning=') ||
  arg.startsWith('--xpack.security.showInsecureClusterWarning=');

// Elasticsearch runs without security, so the mock IdP realm does not exist. Drop the Kibana
// settings and the plugin that need it.
const isKibanaSamlSecurityArg = (arg: string) =>
  arg.startsWith('--xpack.security.authc.providers=') ||
  arg.startsWith('--xpack.security.authc.selector.enabled=') ||
  arg === `--plugin-path=${SAML_IDP_PLUGIN_PATH}`;

/**
 * Scout server config for the insecure cluster warning UI specs, on local stateful classic.
 * Elasticsearch runs with security disabled, and Kibana shows the insecure cluster warning.
 *
 * Usage:
 *   node scripts/scout.js start-server --arch stateful --domain classic --serverConfigSet insecure_cluster_warning
 */
export const servers: ScoutServerConfig = {
  ...defaultConfig,
  esTestCluster: {
    ...defaultConfig.esTestCluster,
    // The roles file and the realm settings need Elasticsearch security.
    files: [],
    serverArgs: [
      ...defaultConfig.esTestCluster.serverArgs.filter((arg) => !arg.startsWith('xpack.security.')),
      'xpack.security.enabled=false',
    ],
  },
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: defaultConfig.kbnTestServer.serverArgs.filter(
      (arg) => !isInsecureClusterWarningArg(arg) && !isKibanaSamlSecurityArg(arg)
    ),
  },
};

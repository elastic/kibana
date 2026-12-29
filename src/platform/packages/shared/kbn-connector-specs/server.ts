/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as authTypeDefinitions from './src/all_auth_types';
import { ApiKeyHeaderWithTlsAuth } from './src/auth_types/api_key_header_with_tls_server';
import { BasicLoginHeaderTokenAuth } from './src/auth_types/basic_login_header_token_server';
import { BasicLoginTokenAuth } from './src/auth_types/basic_login_token_server';
import { BasicWithTlsAuth } from './src/auth_types/basic_with_tls_server';
import { BearerWithTlsAuth } from './src/auth_types/bearer_with_tls_server';
import { KubernetesAksAuth } from './src/auth_types/kubernetes_aks_server';
import { KubernetesEksAuth } from './src/auth_types/kubernetes_eks_server';
import { KubernetesGkeAuth } from './src/auth_types/kubernetes_gke_server';
import { OAuthPassword } from './src/auth_types/oauth_password_server';

export const authTypeSpecs = {
  ...authTypeDefinitions,
  ApiKeyHeaderWithTlsAuth,
  BasicLoginHeaderTokenAuth,
  BasicLoginTokenAuth,
  BasicWithTlsAuth,
  BearerWithTlsAuth,
  KubernetesAksAuth,
  KubernetesEksAuth,
  KubernetesGkeAuth,
  OAuthPassword,
};

export { clientTypes } from './src/lib/clients';
export { getGcpIdToken, parseServiceAccountKey } from './src/auth_types/gcp_jwt_helpers';
export { callToolJson } from './src/lib/mcp/call_tool_helpers';
export { endpointsFileSchema, type EndpointsFile } from './src/endpoints/endpoints_file';
export { addOption, optionHosts, planOption } from './src/endpoints/resolve_endpoints';
export type { OptionPlan } from './src/endpoints/resolve_endpoints';

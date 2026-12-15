/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { APMRouteHandlerResources } from '../../apm_routes/register_apm_server_routes';

/**
 * Ensures the user can write APM settings in every space. The tail-sampling config is one
 * document for the whole project, while `apm_settings_write` can be granted in a single space.
 * Same check as the managed RUM settings (lib/rum/rum_authz.ts).
 */
export async function assertDeploymentWideTailSamplingWrite({
  plugins,
  request,
}: Pick<APMRouteHandlerResources, 'plugins' | 'request'>): Promise<void> {
  const authz = (await plugins.security?.start())?.authz;
  // Without RBAC, routes do not enforce Kibana privileges either.
  if (!authz || !authz.mode.useRbacForRequest(request)) {
    return;
  }
  const { hasAllRequested } = await authz.checkPrivilegesWithRequest(request).globally({
    kibana: [authz.actions.api.get('apm'), authz.actions.api.get('apm_settings_write')],
  });
  if (!hasAllRequested) {
    throw Boom.forbidden('Tail-sampling settings require APM settings write access in all spaces');
  }
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { SloClient } from '@kbn/slo-plugin/server';
import { isActivePlatinumLicense } from '../../../common/license_check';
import type { MinimalAPMRouteHandlerResources } from '../../routes/apm_routes/register_apm_server_routes';
import type { MinimalApmPluginRequestHandlerContext } from '../../routes/typings';

export type ApmSloClient = SloClient;

export async function getApmSloClient({
  context,
  plugins,
  request,
}: {
  context: Pick<MinimalApmPluginRequestHandlerContext, 'licensing'>;
  plugins: Pick<MinimalAPMRouteHandlerResources['plugins'], 'slo'>;
  request: KibanaRequest;
}): Promise<ApmSloClient | undefined> {
  const [sloStart, { license }] = await Promise.all([plugins.slo?.start(), context.licensing]);

  if (!sloStart || !isActivePlatinumLicense(license)) {
    return undefined;
  }

  return sloStart.getSloClientWithRequest(request);
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { telemetryHandler } from '@kbn/as-code-shared-telemetry';
import { writeErrorHandler } from '@kbn/as-code-utils';
import type {
  IKibanaResponse,
  KibanaRequest,
  KibanaResponseFactory,
  Logger,
  RequestHandlerContext,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { UsageCounter } from '@kbn/usage-collection-plugin/server';
import {
  LEGACY_VEGA_PANEL_REPLACEMENT_DEFAULT,
  LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG,
} from '../../../common/constants';

/** Runs a legacy visualization route handler while `vega.legacyPanelReplacement` is on, and answers saved object errors with their status. */
export const handleLegacyVisualizationRequest = async ({
  ctx,
  req,
  res,
  usageCounter,
  logger,
  handler,
}: {
  ctx: RequestHandlerContext;
  req: KibanaRequest;
  res: KibanaResponseFactory;
  usageCounter: UsageCounter | undefined;
  logger: Logger;
  handler: (savedObjectsClient: SavedObjectsClientContract) => Promise<IKibanaResponse>;
}): Promise<IKibanaResponse> =>
  telemetryHandler(req, { usageCounter }, async () => {
    const { core } = await ctx.resolve(['core']);
    const enabled = await core.featureFlags.getBooleanValue(
      LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG,
      LEGACY_VEGA_PANEL_REPLACEMENT_DEFAULT
    );
    if (!enabled) return res.notFound();

    try {
      return await handler(core.savedObjects.client);
    } catch (e) {
      if (SavedObjectsErrorHelpers.isSavedObjectsClientError(e)) {
        return res.customError({
          statusCode: e.output.statusCode,
          body: { message: e.message },
        });
      }
      return writeErrorHandler(e, res, logger, req);
    }
  });

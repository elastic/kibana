/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { boundedString, description, schema, savedObjectId } from '@kbn/config-schema';
import type { HttpServiceSetup, Logger } from '@kbn/core/server';
import { VISUALIZE_SAVED_OBJECT_TYPE } from '@kbn/visualizations-common';
import type { VisualizationSavedObjectAttributes } from '../../common/content_management/v1/types';
import {
  LEGACY_PANEL_REPLACEMENT_API_PATH,
  LEGACY_PANEL_REPLACEMENT_API_VERSION,
} from '../../common/constants';
import { toSerializedVis } from '../saved_objects/to_serialized_vis';
import type { LegacyPanelReplacement } from './types';

// The by-reference `legacy_vis` panel config: the visualization id and the panel settings that the
// replacement passes through. Other keys are dropped.
const bodySchema = schema.object(
  {
    savedObjectId: savedObjectId(),
    title: schema.maybe(boundedString({ maxLength: 1024 })),
    description: schema.maybe(description()),
    hide_title: schema.maybe(schema.boolean()),
    hide_border: schema.maybe(schema.boolean()),
    time_range: schema.maybe(
      schema.object({
        from: boundedString({ maxLength: 256 }),
        to: boundedString({ maxLength: 256 }),
        mode: schema.maybe(schema.oneOf([schema.literal('absolute'), schema.literal('relative')])),
      })
    ),
    drilldowns: schema.maybe(
      schema.arrayOf(
        schema.object(
          {
            label: boundedString({ maxLength: 1024 }),
            trigger: boundedString({ maxLength: 256 }),
            type: boundedString({ maxLength: 256 }),
          },
          // Each drilldown type registers the schema of its other keys, which the dashboard
          // validates when it is saved. The route passes them through, and the payload limit
          // bounds them.
          { unknowns: 'allow' }
        ),
        { maxSize: 100 }
      )
    ),
    // The legacy vis type's own UI state, such as legend settings, passed through to its replacement.
    uiState: schema.maybe(schema.object({}, { unknowns: 'allow' })),
  },
  { unknowns: 'ignore' }
);

/**
 * Registers the internal route that replaces a by-reference legacy visualization panel, using the
 * by-reference replacement registered for the visualization's vis type. It responds with
 * `{ replacementPanel: { type, config } }`, or `{}` to keep the panel.
 */
export const registerLegacyPanelReplacementRoute = (
  http: HttpServiceSetup,
  getLegacyPanelReplacement: (visType: string) => LegacyPanelReplacement | undefined,
  logger: Logger
): void => {
  http
    .createRouter()
    .versioned.post({
      path: LEGACY_PANEL_REPLACEMENT_API_PATH,
      access: 'internal',
      summary: 'Replace a by-reference legacy visualization panel',
      security: {
        authz: {
          enabled: false,
          reason: 'Relies on Saved Objects Client for authorization',
        },
      },
    })
    .addVersion(
      {
        version: LEGACY_PANEL_REPLACEMENT_API_VERSION,
        validate: { request: { body: bodySchema } },
      },
      async (ctx, req, res) => {
        const { savedObjectId: id, ...panelConfig } = req.body;
        const { core } = await ctx.resolve(['core']);

        let savedVis;
        try {
          savedVis = toSerializedVis(
            await core.savedObjects.client.get<VisualizationSavedObjectAttributes>(
              VISUALIZE_SAVED_OBJECT_TYPE,
              id
            )
          );
        } catch (e) {
          if (e.isBoom) {
            return res.customError({
              statusCode: e.output.statusCode,
              body: { message: e.message },
            });
          }
          throw e;
        }

        const replacement = getLegacyPanelReplacement(savedVis.type);
        if (!replacement?.replaceByReference) {
          logger.debug(
            `By-reference legacy ${savedVis.type} panel [${id}] was not replaced, because no by-reference replacement is registered for its vis type`
          );
          return res.ok({ body: {} });
        }

        try {
          const config = replacement.replaceByReference({
            savedObjectId: id,
            savedVis,
            panelConfig,
          });
          return res.ok({
            body: config ? { replacementPanel: { type: replacement.to, config } } : {},
          });
        } catch (e) {
          logger.warn(
            `By-reference legacy ${savedVis.type} panel [${id}] was not replaced, because ${e.message}`
          );
          return res.ok({ body: {} });
        }
      }
    );
};

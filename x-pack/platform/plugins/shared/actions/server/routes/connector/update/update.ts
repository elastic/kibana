/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter } from '@kbn/core/server';
import type { ILicenseState } from '../../../lib';
import { BASE_ACTION_API_PATH } from '../../../../common';
import type { ActionsRequestHandlerContext } from '../../../types';
import { verifyAccessAndContext } from '../../verify_access_and_context';
import { getConnectorResponseSchemaV1 } from '../../../../common/routes/connector/response';
import { transformConnectorResponseV1 } from '../common_transforms';
import type {
  UpdateConnectorBodyV1,
  UpdateConnectorParamsV1,
} from '../../../../common/routes/connector/apis/update';
import {
  getUpdateConnectorBodySchemaV1,
  updateConnectorParamsSchemaV1,
} from '../../../../common/routes/connector/apis/update';
import { DEFAULT_ACTION_ROUTE_SECURITY } from '../../constants';
import { errorHandler } from '../error_handler';
import type { ActionsConfigurationUtilities } from '../../../actions_config';

export const updateConnectorRoute = (
  router: IRouter<ActionsRequestHandlerContext>,
  licenseState: ILicenseState,
  actionsConfigUtils: ActionsConfigurationUtilities
) => {
  router.put(
    {
      path: `${BASE_ACTION_API_PATH}/connector/{id}`,
      security: DEFAULT_ACTION_ROUTE_SECURITY,
      options: {
        access: 'public',
        summary: `Update a connector`,
        tags: ['oas-tag:connectors'],
      },
      validate: {
        request: {
          body: getUpdateConnectorBodySchemaV1(
            actionsConfigUtils.isInboundEventsEnabled(),
            actionsConfigUtils.isCatalogEnabled()
          ),
          params: updateConnectorParamsSchemaV1,
        },
        response: {
          200: {
            description: 'Indicates a successful call.',
            body: () =>
              getConnectorResponseSchemaV1(
                actionsConfigUtils.isInboundEventsEnabled(),
                actionsConfigUtils.isCatalogEnabled()
              ),
          },
          403: {
            description: 'Indicates that this call is forbidden.',
          },
        },
      },
    },
    router.handleLegacyErrors(
      verifyAccessAndContext(licenseState, async function (context, req, res) {
        try {
          const actionsClient = (await context.actions).getActionsClient();
          const { id }: UpdateConnectorParamsV1 = req.params;

          const {
            name,
            config,
            secrets,
            spec_version: specVersion,
            is_inbound_events_enabled: isInboundEventsEnabled,
            is_outbound_actions_enabled: isOutboundActionsEnabled,
          }: UpdateConnectorBodyV1 = req.body;

          return res.ok({
            body: transformConnectorResponseV1(
              await actionsClient.update({
                id,
                action: {
                  name,
                  specVersion,
                  config,
                  secrets,
                  ...(isInboundEventsEnabled !== undefined ? { isInboundEventsEnabled } : {}),
                  ...(isOutboundActionsEnabled !== undefined ? { isOutboundActionsEnabled } : {}),
                },
              }),
              {
                includeInboundEventsField: actionsConfigUtils.isInboundEventsEnabled(),
                includeSpecVersionField: actionsConfigUtils.isCatalogEnabled(),
              }
            ),
          });
        } catch (error) {
          return errorHandler(res, error);
        }
      })
    )
  );
};

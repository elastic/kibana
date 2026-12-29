/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import { transformError } from '@kbn/securitysolution-es-utils';
import {
  ENDPOINT_ARTIFACT_LISTS,
  ENDPOINT_LIST_ITEM_URL,
} from '@kbn/securitysolution-list-constants';
import { buildRouteValidationWithZod, stringifyZodError } from '@kbn/zod-helpers/v4';
import {
  CreateEndpointListItemRequestBody,
  CreateEndpointListItemResponse,
} from '@kbn/securitysolution-endpoint-exceptions-common/api';
import { LISTS_API_ALL } from '@kbn/security-solution-features/constants';

import type { ListsPluginRouter } from '../types';

import { buildSiemResponse, getExceptionListClient } from './utils';
import { endpointDisallowedFields } from './endpoint_disallowed_fields';
import { validateEndpointExceptionItemEntries, validateExceptionListSize } from './validate';

export const createEndpointListItemRoute = (router: ListsPluginRouter): void => {
  router.versioned
    .post({
      access: 'public',
      path: ENDPOINT_LIST_ITEM_URL,
      security: {
        authz: {
          requiredPrivileges: [LISTS_API_ALL],
        },
      },
      spaceIsolated: false,
    })
    .addVersion(
      {
        validate: {
          request: {
            body: buildRouteValidationWithZod(CreateEndpointListItemRequestBody),
          },
        },
        version: '2023-10-31',
      },
      async (context, request, response) => {
        const siemResponse = buildSiemResponse(response);
        try {
          const {
            name,
            tags,
            meta,
            comments,
            description,
            entries,
            item_id: itemId = uuidv4(),
            os_types: osTypes,
            type,
          } = request.body;
          const exceptionLists = await getExceptionListClient(context);
          // The item_id must be unique across all agnostic lists, so this lookup deliberately
          // does not use getEndpointListItem, which ignores items of other lists.
          const exceptionListItem = await exceptionLists.getExceptionListItem({
            id: undefined,
            itemId,
            namespaceType: 'agnostic',
          });
          if (exceptionListItem != null) {
            return siemResponse.error({
              body: `exception list item id: "${itemId}" already exists`,
              statusCode: 409,
            });
          }

          const error = validateEndpointExceptionItemEntries(entries);
          if (error != null) {
            return siemResponse.error(error);
          }
          for (const entry of entries) {
            if (endpointDisallowedFields.includes(entry.field)) {
              return siemResponse.error({
                body: `cannot add endpoint exception item on field ${entry.field}`,
                statusCode: 400,
              });
            }
          }

          const createdList = await exceptionLists.createEndpointListItem({
            comments,
            description,
            entries,
            itemId,
            meta,
            name,
            osTypes,
            tags,
            type,
          });

          const {
            success,
            data,
            error: parseError,
          } = CreateEndpointListItemResponse.safeParse(createdList);
          if (success === false) {
            return siemResponse.error({ body: stringifyZodError(parseError), statusCode: 500 });
          } else {
            const listSizeError = await validateExceptionListSize(
              exceptionLists,
              ENDPOINT_ARTIFACT_LISTS.endpointExceptions.id,
              'agnostic'
            );
            if (listSizeError != null) {
              await exceptionLists.deleteExceptionListItemById({
                id: createdList.id,
                namespaceType: 'agnostic',
              });
              return siemResponse.error(listSizeError);
            }
            return response.ok({ body: data ?? {} });
          }
        } catch (err) {
          const error = transformError(err);
          return siemResponse.error({
            body: error.message,
            statusCode: error.statusCode,
          });
        }
      }
    );
};

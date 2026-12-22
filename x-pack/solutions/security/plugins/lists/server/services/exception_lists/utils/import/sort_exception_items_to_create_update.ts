/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import type { SavedObjectsBulkCreateObject, SavedObjectsBulkUpdateObject } from '@kbn/core/server';
import { getSavedObjectType } from '@kbn/securitysolution-list-utils';
import type {
  BulkErrorSchema,
  ExceptionListItemSchema,
  ExceptionListSchema,
  ImportExceptionListItemSchemaDecoded,
} from '@kbn/securitysolution-io-ts-list-types';
import { getRuleResultFieldsItemErrors } from '@kbn/securitysolution-exceptions-common/rule_result_fields';

import type { ExceptionListSoSchema } from '../../../../schemas/saved_objects';
import { transformCreateCommentsToComments, transformUpdateCommentsToComments } from '..';

export const sortExceptionItemsToUpdateOrCreate = ({
  items,
  existingLists,
  existingItems,
  isOverwrite,
  user,
}: {
  items: ImportExceptionListItemSchemaDecoded[];
  existingLists: Record<string, ExceptionListSchema>;
  existingItems: Record<string, ExceptionListItemSchema>;
  isOverwrite: boolean;
  user: string;
}): {
  errors: BulkErrorSchema[];
  itemsToCreate: Array<SavedObjectsBulkCreateObject<ExceptionListSoSchema>>;
  itemsToUpdate: Array<SavedObjectsBulkUpdateObject<ExceptionListSoSchema>>;
} => {
  const results: {
    errors: BulkErrorSchema[];
    itemsToCreate: Array<SavedObjectsBulkCreateObject<ExceptionListSoSchema>>;
    itemsToUpdate: Array<SavedObjectsBulkUpdateObject<ExceptionListSoSchema>>;
  } = {
    errors: [],
    itemsToCreate: [],
    itemsToUpdate: [],
  };

  for (const chunk of items) {
    const {
      applies_to: appliesTo,
      comments,
      description,
      entries,
      expire_time: expireTime,
      item_id: itemId,
      meta,
      list_id: listId,
      name,
      namespace_type: namespaceType,
      os_types: osTypes,
      tags,
      type,
    } = chunk;
    const dateNow = new Date().toISOString();
    const savedObjectType = getSavedObjectType({ namespaceType });
    // An item that cannot be saved is reported and skipped, and the rest of the import goes on
    const invalidReasons =
      existingLists[listId] == null
        ? []
        : getRuleResultFieldsItemErrors({
            appliesTo,
            entries,
            listType: existingLists[listId].type,
            osTypes,
          });

    if (invalidReasons.length > 0) {
      results.errors = [
        ...results.errors,
        {
          error: {
            message: `Invalid exception item with item_id: "${itemId}": ${invalidReasons.join(
              '; '
            )}`,
            status_code: 400,
          },
          item_id: itemId,
          list_id: listId,
        },
      ];
    } else if (existingLists[listId] == null) {
      results.errors = [
        ...results.errors,
        {
          error: {
            message: `Exception list with list_id: "${listId}", not found for exception list item with item_id: "${itemId}"`,
            status_code: 409,
          },
          item_id: itemId,
          list_id: listId,
        },
      ];
    } else if (existingItems[itemId] == null) {
      const transformedComments = transformCreateCommentsToComments({
        incomingComments: comments,
        user,
      });

      results.itemsToCreate = [
        ...results.itemsToCreate,
        {
          attributes: {
            applies_to: appliesTo,
            comments: transformedComments,
            created_at: dateNow,
            created_by: user,
            description,
            entries,
            expire_time: expireTime,
            immutable: undefined,
            item_id: itemId,
            list_id: listId,
            list_type: 'item',
            meta,
            name,
            os_types: osTypes,
            tags,
            tie_breaker_id: uuidv4(),
            type,
            updated_by: user,
            version: undefined,
          },
          type: savedObjectType,
        },
      ];
    } else if (existingItems[itemId] != null && isOverwrite) {
      if (existingItems[itemId].list_id === listId) {
        const transformedComments = transformUpdateCommentsToComments({
          comments,
          existingComments: existingItems[itemId].comments,
          user,
        });

        // A partial update ignores `undefined`, so an item without `applies_to` clears what the stored item applies to with `null`
        const storedAppliesTo = existingItems[itemId].applies_to;
        const appliesToUpdate = appliesTo ?? (storedAppliesTo != null ? null : undefined);

        results.itemsToUpdate = [
          ...results.itemsToUpdate,
          {
            attributes: {
              applies_to: appliesToUpdate,
              comments: transformedComments,
              description,
              entries,
              meta,
              name,
              os_types: osTypes,
              tags,
              type,
              updated_by: user,
            },
            id: existingItems[itemId].id,
            type: savedObjectType,
          },
        ];
      }
    } else if (existingItems[itemId] != null) {
      results.errors = [
        ...results.errors,
        {
          error: {
            message: `Found that item_id: "${itemId}" already exists. Import of item_id: "${itemId}" skipped.`,
            status_code: 409,
          },
          item_id: itemId,
          list_id: listId,
        },
      ];
    }
  }
  return results;
};

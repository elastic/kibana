/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import { BadRequestError } from '@kbn/securitysolution-es-utils';
import {
  EXCEPTION_APPLIES_TO,
  isRuleResultFieldsItem,
} from '@kbn/securitysolution-exceptions-common/rule_result_fields';
import type { ExceptionAppliesTo } from '@kbn/securitysolution-exceptions-common/rule_result_fields';
import type { NamespaceType } from '@kbn/securitysolution-io-ts-list-types';

import { getExceptionList } from '../../get_exception_list';

import { validateRuleResultFieldsItem } from './validate_item';

type Entries = Parameters<typeof validateRuleResultFieldsItem>[0]['entries'];

interface AppliesToChange {
  /** what the stored item applies to, `undefined` when it does not say */
  stored: ExceptionAppliesTo | null | undefined;
  /** what the request says that the item applies to, `undefined` when it does not say, `null` for the source document fields */
  requested: ExceptionAppliesTo | null | undefined;
}

/**
 * An update that replaces an item needs to send `applies_to` when the stored item applies to the rule result fields.
 * A client that reads an item and writes it back, and does not know `applies_to`, would drop it and turn an item on the
 * rule result fields into one on the source document fields, which would then exclude other alerts than it was written
 * for. The update changes it to the source document fields only with an explicit `null`.
 */
export const assertAppliesToIsNotOmitted = ({ stored, requested }: AppliesToChange): void => {
  if (isRuleResultFieldsItem({ applies_to: stored }) && requested === undefined) {
    throw new BadRequestError(
      `Invalid exception item: it applies to "${EXCEPTION_APPLIES_TO.RULE_RESULT_FIELDS}". The request needs to send "applies_to" with that value, or null to make it apply to the source document fields`
    );
  }
};

/** An update that changes only the attributes that it passes cannot change `applies_to`: it throws when the request would. */
export const assertAppliesToIsNotChanged = ({ stored, requested }: AppliesToChange): void => {
  const appliesToRuleResultFields = EXCEPTION_APPLIES_TO.RULE_RESULT_FIELDS;
  if (isRuleResultFieldsItem({ applies_to: stored }) && requested == null) {
    throw new BadRequestError(
      `Invalid exception item: it applies to "${appliesToRuleResultFields}". The request needs to send "applies_to" with that value`
    );
  }
  if (
    !isRuleResultFieldsItem({ applies_to: stored }) &&
    isRuleResultFieldsItem({ applies_to: requested })
  ) {
    throw new BadRequestError(
      `Invalid exception item: it has no "applies_to" and cannot change to "${appliesToRuleResultFields}"`
    );
  }
};

/**
 * Validates an item that is written to a list: the entries need to fit what the item applies to, and an item that
 * applies to the ES|QL output columns can only be in a list of the types that allow it.
 */
export const validateItemForList = async ({
  savedObjectsClient,
  namespaceType,
  listId,
  appliesTo,
  entries,
  osTypes,
}: {
  savedObjectsClient: SavedObjectsClientContract;
  namespaceType: NamespaceType;
  listId: string;
  appliesTo: ExceptionAppliesTo | null | undefined;
  entries: Entries;
  osTypes: readonly string[] | null | undefined;
}): Promise<void> => {
  // The list is only read for the items that need its type
  const list = isRuleResultFieldsItem({ applies_to: appliesTo })
    ? await getExceptionList({ id: undefined, listId, namespaceType, savedObjectsClient })
    : null;
  validateRuleResultFieldsItem({
    appliesTo,
    entries,
    listType: list?.type,
    osTypes,
  });
};

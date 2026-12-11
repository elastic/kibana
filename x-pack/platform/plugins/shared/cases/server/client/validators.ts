/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { getValidatorForObservableType } from '../../common/observables/validators';
import { compileValuePattern } from '../../common/observables/value_pattern';
import {
  MAX_OBSERVABLE_DESCRIPTION_LENGTH,
  MAX_OBSERVABLE_VALUE_LENGTH,
  OBSERVABLE_TYPES_BUILTIN,
} from '../../common/constants';
import type { ObservablePatch } from '../../common/types/api';
import type { Observable } from '../../common/types/domain';
import { type CasesClient } from './client';
import { getAvailableObservableTypesMap } from './observable_types';

/**
 * Throws an error if the request has custom fields with duplicated keys.
 */
export const validateDuplicatedKeysInRequest = ({
  requestFields = [],
  fieldName,
}: {
  requestFields?: Array<{ key: string }>;
  fieldName: string;
}) => {
  const uniqueKeys = new Set<string>();
  const duplicatedKeys = new Set<string>();

  requestFields.forEach((item) => {
    if (uniqueKeys.has(item.key)) {
      duplicatedKeys.add(item.key);
    } else {
      uniqueKeys.add(item.key);
    }
  });

  if (duplicatedKeys.size > 0) {
    throw Boom.badRequest(
      `Invalid duplicated ${fieldName} keys in request: ${Array.from(duplicatedKeys.values())}`
    );
  }
};

/**
 * Throws an error if the request has observable types with duplicated labels.
 */
export const validateDuplicatedObservableTypesInRequest = ({
  requestFields = [],
}: {
  requestFields?: Array<{ label: string; key: string }>;
}) => {
  const extractLabelFromItem = (item: { label: string }) => item.label.toLowerCase();
  const extractKeyFromItem = (item: { key: string }) => item.key.toLowerCase();

  // NOTE: this prevents adding duplicates for the builtin types
  const builtinLabels = OBSERVABLE_TYPES_BUILTIN.map(extractLabelFromItem);
  const builtinKeys = OBSERVABLE_TYPES_BUILTIN.map(extractKeyFromItem);

  const uniqueLabels = new Set<string>(builtinLabels);
  const uniqueKeys = new Set<string>(builtinKeys);

  const duplicatedLabels = new Set<string>();

  requestFields.forEach((item) => {
    const observableTypeLabel = extractLabelFromItem(item);
    const observableTypeKey = extractKeyFromItem(item);

    if (uniqueKeys.has(observableTypeKey)) {
      duplicatedLabels.add(observableTypeLabel);
    } else {
      uniqueKeys.add(observableTypeKey);
    }

    if (uniqueLabels.has(observableTypeLabel)) {
      duplicatedLabels.add(observableTypeLabel);
    } else {
      uniqueLabels.add(observableTypeLabel);
    }
  });

  if (duplicatedLabels.size > 0) {
    throw Boom.badRequest(
      `Invalid duplicated observable types in request: ${Array.from(duplicatedLabels.values())}`
    );
  }
};

/**
 * Throws an error if an observable type settings entry has no built-in or custom type, repeats a key or a path,
 * or has a value pattern that is on a built-in type or is not valid RE2 syntax.
 */
export const validateObservableTypeSettingsInRequest = ({
  observableTypes = [],
  observableTypeSettings = [],
}: {
  observableTypes?: Array<{ key: string }>;
  observableTypeSettings?: Array<{
    key: string;
    paths?: Array<{ path: string }>;
    valuePattern?: string;
  }>;
}) => {
  const builtinKeys = new Set(OBSERVABLE_TYPES_BUILTIN.map(({ key }) => key));
  const customKeys = new Set(observableTypes.map(({ key }) => key));
  const settingsKeys = new Set<string>();
  const errors: string[] = [];

  observableTypeSettings.forEach(({ key, paths = [], valuePattern }) => {
    const isBuiltin = builtinKeys.has(key);

    if (settingsKeys.has(key)) {
      errors.push(`observable type ${key} has more than one settings entry`);
    }
    settingsKeys.add(key);

    if (!isBuiltin && !customKeys.has(key)) {
      errors.push(`observable type ${key} does not exist`);
    }

    if (isBuiltin && valuePattern !== undefined) {
      errors.push(`built-in observable type ${key} cannot have a value pattern`);
    }

    if (valuePattern !== undefined && compileValuePattern(valuePattern) === null) {
      errors.push(
        `observable type ${key} has a value pattern that is not valid RE2 syntax (lookahead, lookbehind and backreferences are not supported)`
      );
    }

    const pathNames = paths.map(({ path }) => path);
    if (new Set(pathNames).size !== pathNames.length) {
      errors.push(`observable type ${key} has duplicated paths`);
    }
  });

  if (errors.length > 0) {
    throw Boom.badRequest(`Invalid observable type settings in request: ${errors.join(', ')}`);
  }
};

/**
 * Removes the settings entries of custom types that are not in the given observable types.
 */
export const pruneObservableTypeSettings = <T extends { key: string }>({
  observableTypes,
  observableTypeSettings,
}: {
  observableTypes: Array<{ key: string }>;
  observableTypeSettings: T[];
}): T[] => {
  const builtinKeys = new Set(OBSERVABLE_TYPES_BUILTIN.map(({ key }) => key));
  const customKeys = new Set(observableTypes.map(({ key }) => key));

  return observableTypeSettings.filter(({ key }) => builtinKeys.has(key) || customKeys.has(key));
};

/**
 * Throws an error if the request has observable types with duplicated labels.
 */
export const validateDuplicatedObservablesInRequest = ({
  requestFields = [],
}: {
  requestFields?: Array<{ typeKey: string; value: string }>;
}) => {
  const stringifyItem = (item: { value: string; typeKey: string }) =>
    [item.typeKey, item.value].join();

  const uniqueObservables = new Set<string>();
  const duplicatedObservables = new Set<string>();

  requestFields.forEach((item) => {
    if (uniqueObservables.has(stringifyItem(item))) {
      duplicatedObservables.add(stringifyItem(item));
    } else {
      uniqueObservables.add(stringifyItem(item));
    }
  });

  if (duplicatedObservables.size > 0) {
    throw Boom.badRequest(`Invalid duplicated observables in request.`);
  }
};

/**
 * Throws an error if observable type key is not valid
 */
export const validateObservableTypeKeyExists = async (
  casesClient: CasesClient,
  {
    caseOwner,
    observableTypeKey,
  }: {
    caseOwner: string;
    observableTypeKey: string;
  }
) => {
  const observableTypesSet = await getAvailableObservableTypesMap(casesClient, caseOwner);
  if (!observableTypesSet.has(observableTypeKey)) {
    throw Boom.badRequest(`Invalid observable type, key does not exist: ${observableTypeKey}`);
  }
};

const MAX_LISTED_OBSERVABLE_TYPE_KEYS = 10;

/**
 * Throws an error naming the observable type keys the case owner does not have, reading the
 * owner's types once however many observables use them.
 */
export const validateObservableTypeKeysExist = async (
  casesClient: CasesClient,
  { caseOwner, observableTypeKeys }: { caseOwner: string; observableTypeKeys: readonly string[] }
): Promise<void> => {
  const observableTypes = await getAvailableObservableTypesMap(casesClient, caseOwner);
  const unknownKeys = [...new Set(observableTypeKeys)].filter((key) => !observableTypes.has(key));

  if (unknownKeys.length === 0) {
    return;
  }

  const listed = unknownKeys.slice(0, MAX_LISTED_OBSERVABLE_TYPE_KEYS).join(', ');
  const unlisted = unknownKeys.length - MAX_LISTED_OBSERVABLE_TYPE_KEYS;
  throw Boom.badRequest(
    `Invalid observable type, key does not exist: ${listed}${
      unlisted > 0 ? ` and ${unlisted} more` : ''
    }`
  );
};

export const validateObservableValue = (
  observableTypeKey: string | undefined,
  observableValue: unknown
) => {
  const validator = getValidatorForObservableType(observableTypeKey);
  const validationError = validator(observableValue);

  if (validationError) {
    throw Boom.badRequest(
      `Observable value "${observableValue}" is not valid for selected observable type ${observableTypeKey}.`
    );
  }
};

/**
 * Throws an error if a patch changes an observable's value or description to one over the length bounds.
 * Unchanged fields are allowed past the bounds, because stored observables can predate them.
 */
export const validateChangedObservableLengths = (
  storedObservable: Pick<Observable, 'value' | 'description'>,
  { value, description }: ObservablePatch
): void => {
  if (value !== storedObservable.value && value.length > MAX_OBSERVABLE_VALUE_LENGTH) {
    throw Boom.badRequest(
      `The observable value cannot be longer than ${MAX_OBSERVABLE_VALUE_LENGTH} characters.`
    );
  }

  if (
    description !== storedObservable.description &&
    description != null &&
    description.length > MAX_OBSERVABLE_DESCRIPTION_LENGTH
  ) {
    throw Boom.badRequest(
      `The observable description cannot be longer than ${MAX_OBSERVABLE_DESCRIPTION_LENGTH} characters.`
    );
  }
};

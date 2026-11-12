/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { getValidatorForObservableType } from '../../common/observables/validators';
import {
  MAX_CUSTOM_OBSERVABLE_TYPES,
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

const BUILTIN_LABELS_BY_KEY = new Map<string, string>(
  OBSERVABLE_TYPES_BUILTIN.map(({ key, label }) => [key, label])
);

/**
 * An override of a built-in type has no label, or the label that a read fills in.
 * A client can send the label of a read back. The write path removes it.
 */
const isBuiltinOverride = ({ key, label }: { key: string; label?: string }): boolean =>
  BUILTIN_LABELS_BY_KEY.has(key) &&
  (label === undefined || label === BUILTIN_LABELS_BY_KEY.get(key));

/**
 * Throws an error if the request has observable types with duplicated labels.
 */
export const validateDuplicatedObservableTypesInRequest = ({
  requestFields: allRequestFields = [],
}: {
  requestFields?: Array<{ label?: string; key: string }>;
}) => {
  const requestFields = allRequestFields.filter(
    (item): item is { label: string; key: string } =>
      item.label !== undefined && !isBuiltinOverride(item)
  );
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

const isValidPattern = (pattern: string): boolean => {
  try {
    RegExp(pattern);
    return true;
  } catch {
    return false;
  }
};

/**
 * Throws an error if an observable type entry has invalid paths, a value pattern on a built-in
 * type, or no label on a type that is not built in.
 */
export const validateObservableTypePathsInRequest = ({
  requestFields = [],
}: {
  requestFields?: Array<{
    key: string;
    label?: string;
    paths?: Array<{ path: string }>;
    valuePattern?: string;
  }>;
}) => {
  const builtinKeys = new Set(BUILTIN_LABELS_BY_KEY.keys());
  const overrideKeys = new Set<string>();
  const errors: string[] = [];

  requestFields.forEach(({ key, label, paths = [], valuePattern }) => {
    const isBuiltin = builtinKeys.has(key);

    if (!isBuiltin && label === undefined) {
      errors.push(`custom observable type ${key} needs a label`);
    }

    if (isBuiltinOverride({ key, label })) {
      if (overrideKeys.has(key)) {
        errors.push(`built-in observable type ${key} has more than one entry`);
      }
      overrideKeys.add(key);
    }

    if (isBuiltin && valuePattern !== undefined) {
      errors.push(`built-in observable type ${key} cannot have a value pattern`);
    }

    if (valuePattern !== undefined && !isValidPattern(valuePattern)) {
      errors.push(`observable type ${key} has an invalid value pattern`);
    }

    const pathNames = paths.map(({ path }) => path);
    if (new Set(pathNames).size !== pathNames.length) {
      errors.push(`observable type ${key} has duplicated paths`);
    }
  });

  const customTypesCount = requestFields.filter(
    (entry) => entry.label !== undefined && !isBuiltinOverride(entry)
  ).length;
  if (customTypesCount > MAX_CUSTOM_OBSERVABLE_TYPES) {
    errors.push(`the maximum of custom observable types is ${MAX_CUSTOM_OBSERVABLE_TYPES}`);
  }

  if (errors.length > 0) {
    throw Boom.badRequest(`Invalid observable types in request: ${errors.join(', ')}`);
  }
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

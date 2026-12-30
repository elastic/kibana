/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import {
  DEFAULT_OBSERVABLE_TYPES,
  type ObservableTypePath,
} from '../../../common/observables/default_observable_types';
import { resolveObservableTypes } from '../../../common/observables/resolve_observable_types';
import type {
  ObservableTypeConfiguration,
  ObservableTypeSettingConfiguration,
} from '../../../common/types/domain';

export interface ObservableTypeRow {
  key: string;
  label: string;
  isBuiltin: boolean;
  paths: ObservableTypePath[];
  /** Only a custom type can have a value pattern. */
  valuePattern?: string;
}

/** The values of the add and edit flyout of a custom type. */
export interface ObservableTypeFormValue extends ObservableTypeConfiguration {
  valuePattern?: string;
  /** The fields that extraction reads. A flyout without them keeps the fields of the stored type. */
  paths?: ObservableTypePath[];
}

const isBuiltinKey = (key: string): boolean => Object.hasOwn(DEFAULT_OBSERVABLE_TYPES, key);

const toPath = ({ path, enabled, excludedValues }: ObservableTypePath): ObservableTypePath => ({
  path,
  enabled,
  ...(excludedValues && excludedValues.length > 0 && { excludedValues: [...excludedValues] }),
});

/**
 * Builds the rows of the types table. A row holds the type as extraction sees it:
 * the built-in types first, then the custom types in their stored order.
 */
export const toObservableTypeRows = ({
  observableTypes,
  observableTypeSettings,
}: {
  observableTypes: readonly ObservableTypeConfiguration[];
  observableTypeSettings: readonly ObservableTypeSettingConfiguration[];
}): ObservableTypeRow[] => {
  const resolvedTypes = resolveObservableTypes(
    DEFAULT_OBSERVABLE_TYPES,
    observableTypes,
    observableTypeSettings
  );

  // An object lists integer-like keys first, so the order comes from the key lists.
  const orderedKeys = new Set([
    ...Object.keys(DEFAULT_OBSERVABLE_TYPES),
    ...observableTypes.map(({ key }) => key),
  ]);

  return Array.from(orderedKeys)
    .filter((key) => Object.hasOwn(resolvedTypes, key))
    .map((key) => {
      const { label, paths, valuePattern } = resolvedTypes[key];
      return {
        key,
        label,
        isBuiltin: isBuiltinKey(key),
        paths: paths.map(toPath),
        ...(valuePattern !== undefined && !isBuiltinKey(key) && { valuePattern }),
      };
    });
};

/**
 * Returns the custom types of the rows. The configuration stores a built-in type only through its settings.
 */
export const toObservableTypes = (
  rows: readonly ObservableTypeRow[]
): ObservableTypeConfiguration[] =>
  rows.filter(({ isBuiltin }) => !isBuiltin).map(({ key, label }) => ({ key, label }));

/**
 * Returns the settings entries of the rows. A built-in type stores only the fields that differ from
 * its defaults. A custom type stores all its fields and its value pattern. A type with nothing to
 * store has no entry, so the request stays small and a reset removes the entry.
 */
export const toObservableTypeSettings = (
  rows: readonly ObservableTypeRow[]
): ObservableTypeSettingConfiguration[] =>
  rows.flatMap(({ key, isBuiltin, paths, valuePattern }) => {
    if (isBuiltin) {
      const defaultPaths = new Map(
        DEFAULT_OBSERVABLE_TYPES[key].paths.map((entry) => [entry.path, toPath(entry)])
      );
      const changedPaths = paths
        .map(toPath)
        .filter((entry) => !isEqual(entry, defaultPaths.get(entry.path)));

      return changedPaths.length > 0 ? [{ key, paths: changedPaths }] : [];
    }

    if (paths.length === 0 && valuePattern === undefined) {
      return [];
    }

    return [
      {
        key,
        ...(paths.length > 0 && { paths: paths.map(toPath) }),
        ...(valuePattern !== undefined && { valuePattern }),
      },
    ];
  });

/**
 * Returns the rows with the custom type of the flyout added or replaced. The type takes the fields
 * of the flyout, or keeps its stored fields when the flyout has none. An empty value pattern removes the pattern.
 */
export const withObservableTypeFormValue = (
  rows: readonly ObservableTypeRow[],
  { key, label, valuePattern, paths }: ObservableTypeFormValue
): ObservableTypeRow[] => {
  const pattern = valuePattern?.trim() ? valuePattern : undefined;
  const existing = rows.find((row) => row.key === key);
  const updated: ObservableTypeRow = {
    key,
    label,
    isBuiltin: false,
    paths: paths ?? existing?.paths ?? [],
    ...(pattern !== undefined && { valuePattern: pattern }),
  };

  return existing ? rows.map((row) => (row.key === key ? updated : row)) : [...rows, updated];
};

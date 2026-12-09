/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { i18n } from '@kbn/i18n';
import { castArray } from 'lodash';
import type { RE2JS } from 're2js';
import type { ObservablePost } from '../types/api';
import { AUTO_EXTRACT_OBSERVABLE_DESCRIPTION } from '../constants/observables';
import type { DefaultObservableType } from './default_observable_types';
import { DEFAULT_OBSERVABLE_TYPES } from './default_observable_types';
import { getObservableDedupeKey } from './get_observable_dedupe_key';
import { getValidatorForObservableType } from './validators';
import type { SharedValidationFunction } from './validators';
import { compileValuePattern } from './value_pattern';

export const getIPType = (ip: string): 'IPV4' | 'IPV6' => {
  if (ip.includes(':')) {
    return 'IPV6';
  }
  return 'IPV4';
};

export type Maybe<T> = T | null;
export interface FlattedEcsData {
  field: string;
  value?: Maybe<string[]>;
}

interface ExtractionRule {
  typeKey: string;
  valuePattern?: RE2JS;
  /** Set for a custom type: the manual validator of the type, so a value that cannot be edited is not extracted. */
  validateValue?: SharedValidationFunction;
  excludedValues: ReadonlySet<string>;
}

// A value pattern is a regular expression of a user. It never runs on a longer value.
export const MAX_VALUE_LENGTH_FOR_PATTERN = 1024;

export const processObservable = (
  observablesMap: Map<string, ObservablePost>,
  value: string,
  typeKey: string,
  description: string
) => {
  const key = getObservableDedupeKey(typeKey, value);
  if (observablesMap.has(key)) {
    return;
  }
  observablesMap.set(key, {
    typeKey,
    value,
    description,
  });
};

const getRulesByPath = (
  observableTypes: Readonly<Record<string, DefaultObservableType>>
): Map<string, ExtractionRule[]> => {
  const rulesByPath = new Map<string, ExtractionRule[]>();

  for (const { key, paths, valuePattern } of Object.values(observableTypes)) {
    const enabledPaths = paths.filter(({ enabled }) => enabled);
    const isCustomType = !Object.hasOwn(DEFAULT_OBSERVABLE_TYPES, key);

    // A type without an enabled path reads no field, so its pattern is not compiled.
    const compiledPattern =
      enabledPaths.length === 0 || valuePattern === undefined
        ? undefined
        : compileValuePattern(valuePattern);

    // A pattern that RE2 does not compile skips its type.
    if (compiledPattern !== null) {
      for (const { path, excludedValues = [] } of enabledPaths) {
        const rule: ExtractionRule = {
          typeKey: key,
          validateValue: isCustomType ? getValidatorForObservableType(key) : undefined,
          valuePattern: compiledPattern,
          excludedValues: new Set(excludedValues),
        };
        rulesByPath.set(path, [...(rulesByPath.get(path) ?? []), rule]);
      }
    }
  }

  return rulesByPath;
};

const matchesPattern = (valuePattern: RE2JS | undefined, value: string): boolean =>
  !valuePattern ||
  (value.length <= MAX_VALUE_LENGTH_FOR_PATTERN && valuePattern.matcher(value).find());

// helper function to get observables from array of flattened ECS data
export const getObservablesFromEcs = (
  ecsDataArray: FlattedEcsData[][],
  observableTypes: Readonly<Record<string, DefaultObservableType>> = DEFAULT_OBSERVABLE_TYPES
): ObservablePost[] => {
  const observablesMap = new Map<string, ObservablePost>();

  const description = i18n.translate('xpack.cases.caseView.observables.autoExtract.description', {
    defaultMessage: AUTO_EXTRACT_OBSERVABLE_DESCRIPTION,
  });
  const rulesByPath = getRulesByPath(observableTypes);

  for (const ecsData of ecsDataArray) {
    // Most alert fields have no rule. Select the fields with a rule before their values are copied.
    const fieldsWithRules = ecsData.filter(({ field }) => rulesByPath.has(field));

    for (const { field, value } of fieldsWithRules) {
      const rules = rulesByPath.get(field) ?? [];
      const items = value ? castArray(value).filter(Boolean) : [];

      for (const item of items) {
        for (const { typeKey, valuePattern, excludedValues, validateValue } of rules) {
          // The length check of a pattern runs before the validator, so that a huge value is not scanned.
          if (
            !excludedValues.has(item) &&
            matchesPattern(valuePattern, item) &&
            (!validateValue || validateValue(item) === undefined)
          ) {
            processObservable(observablesMap, item, typeKey, description);
          }
        }
      }
    }
  }

  // remove duplicates of key type and value pairs
  return Array.from(observablesMap.values());
};

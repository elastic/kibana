/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DatasetMappingFieldType } from '../../../../common';
import { TYPE_LABEL_BY_VALUE } from '../mapping_editor/constants';

export const INFERRED_FIELD_TYPE_OPTIONS = Object.keys(
  TYPE_LABEL_BY_VALUE
) as DatasetMappingFieldType[];

export const formatInferredFieldTypeLabel = (type: string): string => {
  const key = type as DatasetMappingFieldType;
  return key in TYPE_LABEL_BY_VALUE ? TYPE_LABEL_BY_VALUE[key] : type;
};

export const getEffectiveFieldType = ({
  fieldName,
  inferredType,
  overrides,
}: {
  fieldName: string;
  inferredType: string;
  overrides: Record<string, string>;
}): string => overrides[fieldName] ?? inferredType;

export const applyFieldTypeOverride = ({
  overrides,
  fieldName,
  inferredType,
  nextType,
}: {
  overrides: Record<string, string>;
  fieldName: string;
  inferredType: string;
  nextType: string;
}): Record<string, string> => {
  const nextOverrides = { ...overrides };

  if (nextType === inferredType) {
    delete nextOverrides[fieldName];
  } else {
    nextOverrides[fieldName] = nextType;
  }

  return nextOverrides;
};

export const isFieldTypeOverridden = (
  overrides: Record<string, string>,
  fieldName: string
): boolean => Object.prototype.hasOwnProperty.call(overrides, fieldName);

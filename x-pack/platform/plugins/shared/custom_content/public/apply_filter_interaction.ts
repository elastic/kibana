/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { generateFilters, type FilterManager } from '@kbn/data-plugin/public';
import { getConvertedValueForField, type Filter } from '@kbn/es-query';
import type { FilterableField, FilterableSource } from '@kbn/data-source';
import { ON_APPLY_FILTER } from '@kbn/ui-actions-plugin/common/trigger_ids';
import type { FilterInteraction } from '@kbn/custom-content-renderer';
import type { InteractionHost } from './run_interaction';

// What a number looks like once Liquid has printed it: `1e-7` and `1e+21` as well as `12.5`.
const PLAIN_NUMBER = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

/**
 * Builds the filters a template asked for, the way Discover does (`generateFilters`, which reuses a
 * filter that is already on the dashboard). The template only names a column and a value, so the
 * field must be a plain filterable field of one of the panel's data sources, and the text value is
 * converted to the field's type. Returns none when nothing can be built.
 */
export const buildInteractionFilters = (
  { field, value, negate }: FilterInteraction,
  dataSources: readonly FilterableSource[],
  filterManager: FilterManager
): Filter[] => {
  // The click does not say which query it came from: the first source that has the field and can
  // take the value wins (`status` can be a number in one query and a keyword in another).
  for (const source of dataSources) {
    const sourceField = source.getFieldByName(field);
    const filterValue =
      sourceField && isFilterable(sourceField) ? toFieldValue(sourceField, value) : undefined;
    if (sourceField && filterValue !== undefined) {
      return generateFilters(filterManager, sourceField, filterValue, negate ? '-' : '+', source);
    }
  }
  return [];
};

/** A plain field of the data that the query can filter on, not a scripted one. */
const isFilterable = ({ filterable, scripted }: FilterableField): boolean =>
  filterable === true && !scripted;

/** `Number()` alone would turn " " into 0 and "0x10" into 16, so the text must look like a number. */
const isPlainNumber = (value: string): boolean =>
  PLAIN_NUMBER.test(value) && Number.isFinite(Number(value));

/**
 * The text as the field holds it, converted as `buildPhraseFilter` does (`"5"` to 5, `"true"` to
 * true), so `generateFilters` can find a filter that is already there with `===`. Undefined when the
 * text is not a value of that type.
 */
const toFieldValue = (
  field: FilterableField,
  value: string
): string | number | boolean | undefined => {
  if (field.type === 'number' && !isPlainNumber(value)) return undefined;
  try {
    return getConvertedValueForField(field, value);
  } catch {
    // The text is neither `true` nor `false`, for a boolean field.
    return undefined;
  }
};

/** Applies the filters through the platform trigger, so the dashboard decides what happens to them. */
export const applyFilterInteraction = async (
  interaction: FilterInteraction,
  { dataSources, filterManager, uiActions, embeddable }: InteractionHost
): Promise<void> => {
  const filters = buildInteractionFilters(interaction, dataSources ?? [], filterManager);
  if (filters.length === 0) return;
  await uiActions.executeTriggerActions(ON_APPLY_FILTER, { filters, embeddable });
};

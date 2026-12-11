/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFieldInventory } from './field_inventory';
import {
  describeKnownDefinitions,
  getEntityTypeKIs,
  listDatasets,
  summarizeTypeKIs,
} from './known_knowledge';
import { presentNotes, summarizeFamilies, type CatalogueContext } from './metric_catalogue';

const MAX_DATASETS = 40;
// Beyond this the catalogue still marks each steady field with its value.
const MAX_STEADY_FIELDS = 80;

/**
 * One compact answer: datasets and which known tables cover them, streams that share a metric
 * schema, entity types, known definitions (summary), live metric families, what pruning dropped,
 * and what aggregations mean for the field types present.
 */
export const getSourceOverview = async (context: CatalogueContext) => {
  const [datasets, { typeKIs }, known, inventory] = await Promise.all([
    listDatasets(context),
    getEntityTypeKIs(context),
    describeKnownDefinitions(context),
    getFieldInventory(context),
  ]);
  return {
    datasets: datasets
      .slice(0, MAX_DATASETS)
      .map(({ dataset, known_entity_tables: tables }) =>
        tables.length > 0 ? { dataset, known_tables: tables } : { dataset }
      ),
    ...(datasets.length > MAX_DATASETS ? { datasets_total: datasets.length } : {}),
    streams: inventory.streams,
    stream_families: inventory.stream_families,
    entity_types: summarizeTypeKIs(typeKIs).map(
      ({ entity_type: entityType, entity_fields: entityFields, member_count: members }) => ({
        entity_type: entityType,
        entity_fields: entityFields,
        members,
      })
    ),
    known_definitions: known.definitions.map(
      ({ signal, entity_type: entityType, unit, direction, hint, fields }) => ({
        signal,
        entity_type: entityType,
        unit,
        direction,
        hint: `${hint.comparison} ${hint.threshold} over ${hint.window}`,
        fields: fields.map(({ field }) => field),
      })
    ),
    known_skipped: known.skipped.map(({ signal, reason }) => ({ signal, reason })),
    ...summarizeFamilies(inventory.fields),
    steady_fields: inventory.steady_fields.slice(0, MAX_STEADY_FIELDS),
    ...(inventory.steady_fields.length > MAX_STEADY_FIELDS
      ? { steady_fields_total: inventory.steady_fields.length }
      : {}),
    pruned: inventory.pruned,
    notes: presentNotes(inventory.fields),
  };
};

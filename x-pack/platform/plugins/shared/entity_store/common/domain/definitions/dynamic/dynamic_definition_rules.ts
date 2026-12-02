/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import type { z } from '@kbn/zod/v4';
import type { Condition } from '@kbn/streamlang';
import {
  isLiteralFieldPath,
  MAX_DYNAMIC_IDENTITY_FIELDS,
  type DynamicMetric,
  type DynamicSource,
} from './dynamic_block_schema';
import { ENTITY_ID_FIELD, isNotEmptyCondition } from '../common_fields';
import type {
  CalculatedEntityIdentity,
  EntityDefinitionWithoutId,
  EntityIdentity,
  EuidRanking,
} from '../entity_schema';

/** Name of the rule that an attribute of a `dynamic` source may not read an identity field. */
export const NO_IDENTITY_ATTRIBUTE_RULE = 'attributes are not identity fields';
/** Name of the rule that a metric of a `dynamic` source may not read an identity field. */
export const NO_IDENTITY_METRIC_RULE = 'metrics are not identity fields';
/** Name of the rule that attribute output names stay off reserved inventory columns. */
export const ATTRIBUTE_NAME_RULE = 'attribute names';
/** Name of the rule that metric output names stay off reserved inventory columns and attributes. */
export const METRIC_NAME_RULE = 'metric names';
/** Name of the rule that the same metric name keeps the same agg and unit across sources. */
export const METRIC_CONSISTENCY_RULE = 'metric consistency across sources';
/** Name of the rule that a display label is for an attribute of a source or an identity field. */
export const DISPLAY_LABEL_RULE = 'display labels are identity fields or attributes';
/** Name of the rule that a suggested filter is an attribute of a source or an identity field. */
export const SUGGESTED_FILTER_RULE = 'suggested filters are attributes or identity fields';
/** Name of the rule restricting `identityField` to what the inventory can group by. */
export const SERVABLE_IDENTITY_RULE = 'servable identity';

/** Column the inventory writes the last-seen timestamp to, so no identity field may take its name. */
export const RESERVED_LAST_SEEN_FIELD = 'last_seen';
/** Column the inventory writes the entity id to, so no metric may take its name. */
export const RESERVED_ENTITY_ID_FIELD = 'entity.id';
/**
 * Prefix of the inventory's helper columns that keep an identity field's raw value (`raw:entity.id`),
 * so no attribute or metric name may start with it.
 */
export const RESERVED_RAW_COLUMN_PREFIX = 'raw:';

type DefinitionWithDynamic = Pick<EntityDefinitionWithoutId, 'identityField' | 'dynamic'>;

const rankingCompositionFields = (ranking: EuidRanking): string[][] =>
  ranking.branches.flatMap((branch) =>
    branch.ranking.map((composition) =>
      composition.flatMap((part) => ('field' in part ? [part.field] : []))
    )
  );

/**
 * The fields of each identity composition, in ranking order: `[[field]]` for a single field, one
 * list per ranking composition otherwise (a servable ranking has exactly one, unconditional branch).
 */
export const getIdentityCompositions = (identityField: EntityIdentity): string[][] =>
  'singleField' in identityField
    ? [[identityField.singleField]]
    : rankingCompositionFields(identityField.euidRanking);

/** Every field an identity reads: the single field, or every field of every ranking composition. */
export const getIdentityFields = (identityField: EntityIdentity): string[] => [
  ...new Set(getIdentityCompositions(identityField).flat()),
];

const compositionPresenceFilter = (fields: readonly string[]): Condition =>
  fields.length === 1
    ? isNotEmptyCondition(fields[0])
    : { and: fields.map((field) => isNotEmptyCondition(field)) };

/**
 * The `documentsFilter` a servable ranking must carry: every field of a composition present and
 * non-empty, for any of its compositions. The built-in `host` declares exactly this filter.
 */
export const getPresenceFilter = (compositions: ReadonlyArray<readonly string[]>): Condition =>
  compositions.length === 1
    ? compositionPresenceFilter(compositions[0])
    : { or: compositions.map(compositionPresenceFilter) };

const literalFieldMessage = (field: string): string =>
  `${SERVABLE_IDENTITY_RULE}: "${field}" must be a literal field path (no wildcards, expressions, quoting or whitespace), the inventory groups on raw mapped fields`;

const reservedFieldMessage = `${SERVABLE_IDENTITY_RULE}: "${RESERVED_LAST_SEEN_FIELD}" is the inventory's own output column and cannot be an identity field`;

const checkCalculatedIdentity = (
  identityField: CalculatedEntityIdentity,
  addIssue: (path: PropertyKey[], message: string) => void
): void => {
  const { euidRanking, fieldEvaluations, documentsFilter } = identityField;
  if (fieldEvaluations !== undefined && fieldEvaluations.length > 0) {
    addIssue(
      ['identityField', 'fieldEvaluations'],
      `${SERVABLE_IDENTITY_RULE}: the inventory never computes ids per document; remove fieldEvaluations`
    );
  }

  // The presence filter is only defined for one unconditional branch of literal fields.
  let rankingIsServable = true;
  if (euidRanking.branches.length !== 1) {
    rankingIsServable = false;
    addIssue(
      ['identityField', 'euidRanking', 'branches'],
      `${SERVABLE_IDENTITY_RULE}: the inventory serves exactly one ranking branch, got ${euidRanking.branches.length}`
    );
  }
  euidRanking.branches.forEach((branch, branchIndex) => {
    const branchPath = ['identityField', 'euidRanking', 'branches', branchIndex];
    if (branch.when !== undefined) {
      rankingIsServable = false;
      addIssue(
        [...branchPath, 'when'],
        `${SERVABLE_IDENTITY_RULE}: the inventory serves one unconditional ranking branch; remove when`
      );
    }
    branch.ranking.forEach((composition, compositionIndex) => {
      composition.forEach((part, partIndex) => {
        if (!('field' in part)) {
          return;
        }
        const fieldPath = [...branchPath, 'ranking', compositionIndex, partIndex, 'field'];
        if (!isLiteralFieldPath(part.field)) {
          rankingIsServable = false;
          addIssue(fieldPath, literalFieldMessage(part.field));
        }
        if (part.field === RESERVED_LAST_SEEN_FIELD) {
          addIssue(fieldPath, reservedFieldMessage);
        }
      });
    });
  });

  const fieldCount = getIdentityFields(identityField).length;
  if (fieldCount > MAX_DYNAMIC_IDENTITY_FIELDS) {
    addIssue(
      ['identityField', 'euidRanking'],
      `${SERVABLE_IDENTITY_RULE}: at most ${MAX_DYNAMIC_IDENTITY_FIELDS} distinct identity fields, got ${fieldCount}`
    );
  }

  if (!rankingIsServable) {
    return;
  }
  const expected = getPresenceFilter(rankingCompositionFields(euidRanking));
  if (!isEqual(documentsFilter, expected)) {
    addIssue(
      ['identityField', 'documentsFilter'],
      `${SERVABLE_IDENTITY_RULE}: documentsFilter must be exactly the presence filter of the ranking (every field of a composition present and non-empty, for any composition, in ranking order); expected ${JSON.stringify(
        expected
      )}`
    );
  }
};

const checkMetricNamesAndFields = (
  sources: readonly DynamicSource[],
  identityFields: ReadonlySet<string>,
  attributeNames: ReadonlySet<string>,
  addIssue: (path: PropertyKey[], message: string) => void
): Map<string, { agg: DynamicMetric['agg']; unit: DynamicMetric['unit']; path: PropertyKey[] }> => {
  const firstByName = new Map<
    string,
    { agg: DynamicMetric['agg']; unit: DynamicMetric['unit']; path: PropertyKey[] }
  >();

  sources.forEach((source, sourceIndex) => {
    (source.metrics ?? []).forEach((metric, metricIndex) => {
      const namePath: PropertyKey[] = [
        'dynamic',
        'sources',
        sourceIndex,
        'metrics',
        metricIndex,
        'name',
      ];
      const fieldPath: PropertyKey[] = [
        'dynamic',
        'sources',
        sourceIndex,
        'metrics',
        metricIndex,
        'field',
      ];

      if (identityFields.has(metric.field)) {
        addIssue(
          fieldPath,
          `${NO_IDENTITY_METRIC_RULE}: "${metric.field}" is an identity field; every row already carries it`
        );
      }
      if (metric.field === RESERVED_LAST_SEEN_FIELD || metric.field === RESERVED_ENTITY_ID_FIELD) {
        addIssue(
          fieldPath,
          `${METRIC_NAME_RULE}: "${metric.field}" is a reserved inventory column and cannot be a metric field`
        );
      }
      if (identityFields.has(metric.name)) {
        addIssue(
          namePath,
          `${METRIC_NAME_RULE}: "${metric.name}" is an identity field and cannot be a metric column`
        );
      }
      if (metric.name === RESERVED_LAST_SEEN_FIELD || metric.name === RESERVED_ENTITY_ID_FIELD) {
        addIssue(
          namePath,
          `${METRIC_NAME_RULE}: "${metric.name}" is a reserved inventory column and cannot be a metric`
        );
      }
      if (metric.name.startsWith(RESERVED_RAW_COLUMN_PREFIX)) {
        addIssue(
          namePath,
          `${METRIC_NAME_RULE}: "${metric.name}" starts with "${RESERVED_RAW_COLUMN_PREFIX}", the prefix of the inventory's raw identity columns`
        );
      }
      if (attributeNames.has(metric.name)) {
        addIssue(
          namePath,
          `${METRIC_NAME_RULE}: "${metric.name}" is already an attribute of a source; move it off attributes before declaring it as a metric`
        );
      }

      const prior = firstByName.get(metric.name);
      if (!prior) {
        firstByName.set(metric.name, {
          agg: metric.agg,
          unit: metric.unit,
          path: namePath,
        });
        return;
      }
      if (prior.agg !== metric.agg || prior.unit !== metric.unit) {
        addIssue(
          namePath,
          `${METRIC_CONSISTENCY_RULE}: metric "${
            metric.name
          }" must keep the same agg and the same unit on every source (first seen as agg "${
            prior.agg
          }"${prior.unit !== undefined ? ` unit "${prior.unit}"` : ' with no unit'})`
        );
      }
    });
  });

  return firstByName;
};

/**
 * Whole-definition rules for a definition carrying `dynamic`: its identity must be servable as
 * ES|QL `BY` keys, no attribute or metric may read an identity field, attribute and metric names
 * stay off reserved columns and the raw column prefix, metric names stay off attributes, the same
 * metric name keeps the same agg and unit across sources, every display label is for an attribute
 * or an identity field, and every suggested filter is an attribute or an identity field. A
 * definition without `dynamic` is never checked.
 */
export const assertDynamicDefinitionRules = (
  definition: DefinitionWithDynamic,
  ctx: z.RefinementCtx
): void => {
  const { identityField, dynamic } = definition;
  if (!dynamic) {
    return;
  }
  const addIssue = (path: PropertyKey[], message: string): void => {
    ctx.addIssue({ code: 'custom', path, message });
  };

  if (identityField.skipTypePrepend === true) {
    addIssue(
      ['identityField', 'skipTypePrepend'],
      `${SERVABLE_IDENTITY_RULE}: entity ids keep the type prefix; remove skipTypePrepend`
    );
  }
  if ('singleField' in identityField) {
    if (!isLiteralFieldPath(identityField.singleField)) {
      addIssue(['identityField', 'singleField'], literalFieldMessage(identityField.singleField));
    }
    if (identityField.singleField === RESERVED_LAST_SEEN_FIELD) {
      addIssue(['identityField', 'singleField'], reservedFieldMessage);
    }
  } else {
    checkCalculatedIdentity(identityField, addIssue);
  }

  const identityFields = new Set(getIdentityFields(identityField));
  dynamic.sources.forEach((source, sourceIndex) => {
    (source.attributes ?? []).forEach(({ name, field }, attributeIndex) => {
      if (name.startsWith(RESERVED_RAW_COLUMN_PREFIX)) {
        addIssue(
          ['dynamic', 'sources', sourceIndex, 'attributes', attributeIndex, 'name'],
          `${ATTRIBUTE_NAME_RULE}: "${name}" starts with "${RESERVED_RAW_COLUMN_PREFIX}", the prefix of the inventory's raw identity columns`
        );
      }
      if (identityFields.has(field)) {
        addIssue(
          ['dynamic', 'sources', sourceIndex, 'attributes', attributeIndex, 'field'],
          `${NO_IDENTITY_ATTRIBUTE_RULE}: "${field}" is an identity field; every row already carries it`
        );
      }
    });
  });

  const attributeNames = new Set(
    dynamic.sources.flatMap(({ attributes = [] }) => attributes.map(({ name }) => name))
  );
  checkMetricNamesAndFields(dynamic.sources, identityFields, attributeNames, addIssue);
  (dynamic.displayLabels ?? []).forEach(({ name }, index) => {
    if (!attributeNames.has(name) && !identityFields.has(name)) {
      addIssue(
        ['dynamic', 'displayLabels', index, 'name'],
        `${DISPLAY_LABEL_RULE}: "${name}" is neither an attribute of a source nor an identity field`
      );
    }
  });
  (dynamic.suggestedFilters ?? []).forEach((name, index) => {
    if (name === ENTITY_ID_FIELD) {
      addIssue(
        ['dynamic', 'suggestedFilters', index],
        `${SUGGESTED_FILTER_RULE}: "${name}" is the entity id column and cannot be a suggested filter`
      );
    } else if (!attributeNames.has(name) && !identityFields.has(name)) {
      addIssue(
        ['dynamic', 'suggestedFilters', index],
        `${SUGGESTED_FILTER_RULE}: "${name}" is neither an attribute of a source nor an identity field`
      );
    }
  });
};

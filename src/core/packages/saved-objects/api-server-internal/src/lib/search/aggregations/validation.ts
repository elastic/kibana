/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ObjectType } from '@kbn/config-schema';
import { isPlainObject, isArray, castArray } from 'lodash';

import type { IndexMapping } from '@kbn/core-saved-objects-base-server-internal';
import { getRootFields, matchesAclField, reachesLeafField } from '../../utils';
import {
  isObjectTypeAttribute,
  rewriteObjectTypeAttribute,
  isRootLevelAttribute,
  rewriteRootLevelAttribute,
} from './validation_utils';
import { aggregationSchemas } from './aggs_types';
import {
  NAMESPACES_FIELD,
  reachesTarget,
  topHitsTargets,
  type FindAggregationRules,
} from './find_rules';

const aggregationKeys = ['aggs', 'aggregations'];

interface ValidationContext {
  allowedTypes: string[];
  indexMapping: IndexMapping;
  currentPath: string[];
  rules?: FindAggregationRules;
  aggregationType?: string;
}

/**
 * Validate an aggregation structure against the declared mappings and
 * aggregation schemas, and rewrite the attribute fields using the KQL-like syntax
 * - `{type}.attributes.{attribute}` to `{type}.{attribute}`
 * - `{type}.{rootField}` to `{rootField}`
 *
 * With `rules`, also applies the stricter rules of `GET /api/saved_objects/_find`.
 * throws on the first validation error if any is encountered.
 */
export const validateAndConvertAggregations = (
  allowedTypes: string[],
  aggs: Record<string, estypes.AggregationsAggregationContainer>,
  indexMapping: IndexMapping,
  rules?: FindAggregationRules
): Record<string, estypes.AggregationsAggregationContainer> => {
  return validateAggregations(aggs, {
    allowedTypes,
    indexMapping,
    currentPath: [],
    rules,
  });
};

/**
 * Validate a record of aggregation containers,
 * Which can either be the root level aggregations (`SearchRequest.body.aggs`)
 * Or a nested record of aggregation (`SearchRequest.body.aggs.myAggregation.aggs`)
 */
const validateAggregations = (
  aggregations: Record<string, estypes.AggregationsAggregationContainer>,
  context: ValidationContext
) => {
  return Object.entries(aggregations).reduce<
    Record<string, estypes.AggregationsAggregationContainer>
  >((memo, [aggrName, aggrContainer]) => {
    memo[aggrName] = validateAggregation(aggrContainer, childContext(context, aggrName));
    return memo;
  }, {});
};

/**
 * Validate an aggregation container, e.g an entry of `SearchRequest.body.aggs`, or
 * from a nested aggregation record, including its potential nested aggregations.
 */
const validateAggregation = (
  aggregation: estypes.AggregationsAggregationContainer,
  context: ValidationContext
) => {
  const container = validateAggregationContainer(aggregation, context);

  if (aggregation.aggregations) {
    container.aggregations = validateAggregations(
      aggregation.aggregations,
      childContext(context, 'aggregations')
    );
  }
  if (aggregation.aggs) {
    container.aggs = validateAggregations(aggregation.aggs, childContext(context, 'aggs'));
  }

  return container;
};

/**
 * Validates root-level aggregation of given aggregation container
 * (ignoring its nested aggregations)
 */
const validateAggregationContainer = (
  container: estypes.AggregationsAggregationContainer,
  context: ValidationContext
) => {
  return Object.entries(container).reduce<estypes.AggregationsAggregationContainer>(
    (memo, [aggName, aggregation]) => {
      if (!aggregationKeys.includes(aggName)) {
        (memo as Record<string, unknown>)[aggName] = validateAggregationType(aggName, aggregation, {
          ...childContext(context, aggName),
          aggregationType: aggName,
        });
      }
      return memo;
    },
    {}
  );
};

const validateAggregationType = (
  aggregationType: string,
  aggregation: Record<string, any>,
  context: ValidationContext
) => {
  const aggregationSchema = aggregationSchemas[aggregationType];
  if (!aggregationSchema) {
    throw new Error(
      `[${context.currentPath.join(
        '.'
      )}] ${aggregationType} aggregation is not valid (or not registered yet)`
    );
  }

  validateAggregationStructure(aggregationSchema, aggregation, context);
  const rewritten = validateAndRewriteFieldAttributes(aggregation, context);
  if (restrictsNamespaces(context) && rewritten.field === NAMESPACES_FIELD) {
    rejectNamespacesRegex(rewritten, context);
  }
  return aggregationType === 'top_hits' ? hideFromTopHits(rewritten, context) : rewritten;
};

const restrictsNamespaces = ({ rules }: ValidationContext): boolean => Boolean(rules?.namespaces);

/** A regex `include` or `exclude` cannot be limited to the caller's spaces, so it is refused. */
const rejectNamespacesRegex = (terms: Record<string, any>, { currentPath }: ValidationContext) => {
  const regexKey = ['include', 'exclude'].find((key) => typeof terms[key] === 'string');
  if (regexKey) {
    throw new Error(
      `[${currentPath.join('.')}] ${regexKey} must be a list of spaces on ${NAMESPACES_FIELD}`
    );
  }
};

/**
 * Keeps hidden fields out of the documents that a `top_hits` aggregation returns: the stored ACL,
 * and with the `_find` rules, the fields of `topHitsTargets`. Whenever the request fetches
 * `_source`, its source filter excludes them. Elasticsearch fetches no `_source` for a request that
 * sets `stored_fields` without `_source`, so that request stays as it is, unless `stored_fields`
 * names `_source`: then Elasticsearch fetches it whatever `_source` says, so the excludes are always
 * added. A sort on a hidden field is refused, because the order of the hits would show its values.
 * `docvalue_fields`, `stored_fields`, and `highlight.fields` entries that name one are refused too.
 * Patterns such as `*` stay accepted, as before, and `find` removes the values they return (see
 * `removeHiddenFieldsFromTopHits`). The `_find` rules also refuse `highlight`, which takes its own
 * queries, and when they hide `namespaces`, any `explain` but `false`, which can print the values a
 * query matched. The schema and Elasticsearch both accept `explain` as the string `"true"`.
 */
const hideFromTopHits = (
  topHits: Record<string, any>,
  { currentPath, rules }: ValidationContext
): Record<string, any> => {
  const path = currentPath.join('.');
  rejectUnsupportedOptions(topHits, path, rules);

  const targets = topHitsTargets(rules);
  const isHidden = reachesTarget(targets);
  const hiddenField =
    sortFieldNames(topHits.sort).find(isHidden) ??
    [
      ...fieldNames(topHits.docvalue_fields),
      ...fieldNames(topHits.stored_fields),
      ...highlightFieldNames(topHits.highlight),
    ].find((name) => !name.includes('*') && isHidden(name));
  if (hiddenField !== undefined) {
    throw new Error(`[${path}] Invalid attribute path: ${hiddenField}`);
  }

  const { _source: source } = topHits;
  const storedFieldsFetchSource = fieldNames(topHits.stored_fields).includes('_source');
  if (
    !storedFieldsFetchSource &&
    (source === false || (source === undefined && topHits.stored_fields !== undefined))
  ) {
    return topHits;
  }
  return {
    ...topHits,
    _source: {
      ...(typeof source === 'boolean' || source === undefined
        ? {}
        : { includes: castArray(source) }),
      excludes: targets.flatMap(({ sourceExcludes }) => sourceExcludes),
    },
  };
};

const rejectUnsupportedOptions = (
  topHits: Record<string, any>,
  path: string,
  rules?: FindAggregationRules
) => {
  if (rules && 'highlight' in topHits) {
    throw new Error(`[${path}] highlight is not supported`);
  }
  if (rules?.namespaces && topHits.explain !== undefined && topHits.explain !== false) {
    throw new Error(`[${path}] explain is not supported`);
  }
};

/** The strings of a field option: one field, or a list of fields. */
const fieldNames = (fields: unknown): string[] =>
  castArray(fields ?? []).filter((field): field is string => typeof field === 'string');

/** The field names of a `sort` option: a field, an object keyed by field, or a list of either. */
const sortFieldNames = (sort: unknown): string[] =>
  castArray(sort ?? []).flatMap((entry) =>
    isPlainObject(entry) ? Object.keys(entry as object) : fieldNames(entry)
  );

/** The field names of a `highlight` option: `fields` is keyed by field, or lists such objects. */
const highlightFieldNames = (highlight: unknown): string[] =>
  isPlainObject(highlight)
    ? castArray((highlight as Record<string, unknown>).fields ?? []).flatMap((entry) =>
        isPlainObject(entry) ? Object.keys(entry as object) : fieldNames(entry)
      )
    : [];

/**
 * Validate an aggregation structure against its declared schema.
 */
const validateAggregationStructure = (
  schema: ObjectType,
  aggObject: unknown,
  context: ValidationContext
) => {
  return schema.validate(aggObject, {}, context.currentPath.join('.'));
};

/**
 * List of fields that have an attribute path as value
 *
 * @example
 * ```ts
 * avg: {
 *  field: 'alert.attributes.actions.group',
 * },
 * ```
 */
const attributeFields = ['field', 'path'];
/**
 * List of fields that have a Record<attribute path, value> as value
 *
 * @example
 * ```ts
 * filter: {
 *  term: {
 *    'alert.attributes.actions.group': 'value'
 *  },
 * },
 * ```
 */
const attributeMaps = ['term'];

const validateAndRewriteFieldAttributes = (
  aggregation: Record<string, any>,
  context: ValidationContext
) => {
  return recursiveRewrite(aggregation, context, []);
};

const recursiveRewrite = (
  currentLevel: Record<string, any>,
  context: ValidationContext,
  parents: string[]
): Record<string, any> => {
  return Object.entries(currentLevel).reduce(
    (memo, [key, value]) => {
      // `range` keys are field names that are not validated or rewritten, so only hidden fields are refused.
      if (
        lastParent(parents) === 'range' &&
        (matchesAclField(key) ||
          (restrictsNamespaces(context) && reachesLeafField(key, NAMESPACES_FIELD)))
      ) {
        throw new Error(
          `[${[...context.currentPath, key].join('.')}] Invalid attribute path: ${key}`
        );
      }
      const rewriteKey = isAttributeKey(parents);
      const rewriteValue = isAttributeValue(key, value);

      const nestedContext = childContext(context, key);
      const newKey = rewriteKey ? validateAndRewriteAttributePath(key, nestedContext) : key;

      let newValue = value;
      if (rewriteValue) {
        newValue = validateAndRewriteAttributePath(value, nestedContext);
      } else if (isArray(value)) {
        newValue = value.map((v) =>
          isPlainObject(v) ? recursiveRewrite(v, nestedContext, parents) : v
        );
      } else if (isPlainObject(value)) {
        newValue = recursiveRewrite(value, nestedContext, [...parents, key]);
      }

      memo[newKey] = newValue;
      return memo;
    },
    {} as Record<string, unknown>
  );
};

const childContext = (context: ValidationContext, path: string): ValidationContext => {
  return {
    ...context,
    currentPath: [...context.currentPath, path],
  };
};

const lastParent = (parents: string[]) => {
  if (parents.length) {
    return parents[parents.length - 1];
  }
  return undefined;
};

const isAttributeKey = (parents: string[]) => {
  const last = lastParent(parents);
  if (last) {
    return attributeMaps.includes(last);
  }
  return false;
};

const isAttributeValue = (fieldName: string, fieldValue: unknown): boolean => {
  return attributeFields.includes(fieldName) && typeof fieldValue === 'string';
};

const isRootField = (fieldName: string): boolean => {
  return getRootFields().includes(fieldName);
};

const validateAndRewriteAttributePath = (attributePath: string, context: ValidationContext) => {
  const rewritten = rewriteAttributePath(attributePath, context);
  const allowedOnNamespaces = context.aggregationType === 'terms' && rewritten === NAMESPACES_FIELD;
  if (
    rewritten === undefined ||
    (restrictsNamespaces(context) &&
      reachesLeafField(rewritten, NAMESPACES_FIELD) &&
      !allowedOnNamespaces)
  ) {
    throw new Error(`[${context.currentPath.join('.')}] Invalid attribute path: ${attributePath}`);
  }
  return rewritten;
};

const rewriteAttributePath = (
  attributePath: string,
  { allowedTypes, indexMapping }: ValidationContext
): string | undefined => {
  if (isRootLevelAttribute(attributePath, indexMapping, allowedTypes)) {
    return rewriteRootLevelAttribute(attributePath);
  }
  if (isObjectTypeAttribute(attributePath, indexMapping, allowedTypes)) {
    return rewriteObjectTypeAttribute(attributePath);
  }
  if (isRootField(attributePath)) {
    return attributePath;
  }
  return undefined;
};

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
import { isPlainObject, isArray } from 'lodash';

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
  childScope,
  NAMESPACES_FIELD,
  type AggregationScope,
  type FindAggregationRules,
} from './find_rules';
import { hideFromTopHits } from './hide_from_top_hits';

const aggregationKeys = ['aggs', 'aggregations'];

interface ValidationContext {
  allowedTypes: string[];
  indexMapping: IndexMapping;
  currentPath: string[];
  scope: AggregationScope;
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
    scope: 'root',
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
  const subContext = { ...context, scope: childScope(aggregation, context.scope) };

  if (aggregation.aggregations) {
    container.aggregations = validateAggregations(
      aggregation.aggregations,
      childContext(subContext, 'aggregations')
    );
  }
  if (aggregation.aggs) {
    container.aggs = validateAggregations(aggregation.aggs, childContext(subContext, 'aggs'));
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
  const aggregationTypes = Object.keys(container).filter((key) => !aggregationKeys.includes(key));
  // One aggregation per container keeps the scope of its sub-aggregations unambiguous.
  if (context.rules && aggregationTypes.length !== 1) {
    throw new Error(
      `[${context.currentPath.join('.')}] an aggregation must define exactly one aggregation type`
    );
  }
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

const restrictsNamespaces = ({ rules, scope }: ValidationContext): boolean =>
  Boolean(rules?.namespaces) && scope === 'root';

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

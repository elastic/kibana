/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { escapeRegExp } from 'lodash';
import {
  fromKueryExpression,
  getKqlFieldNames,
  nodeTypes,
  type KueryNode,
  type Query,
} from '@kbn/es-query';

import type { IndexPattern } from '../types';

/** ES|QL only sees mapped fields; data view runtime and scripted fields would be missing columns. */
export const isDataViewOnlyField = (indexPattern: IndexPattern, fieldName: string): boolean => {
  const field = indexPattern.getFieldByName(fieldName);
  return Boolean(field?.runtime || field?.scripted);
};

const getDataViewOnlyFieldNames = (indexPattern: IndexPattern): string[] =>
  indexPattern.fields
    .filter((field) => isDataViewOnlyField(indexPattern, field.name))
    .map((field) => field.name);

/** KQL field selectors can contain `*` wildcards, such as `runtime_*`. */
const selectorMatchesField = (selector: string, fieldName: string): boolean =>
  selector.includes('*')
    ? new RegExp(`^${selector.split('*').map(escapeRegExp).join('.*')}$`).test(fieldName)
    : selector === fieldName;

const isLoneWildcard = (node: KueryNode): boolean =>
  nodeTypes.wildcard.isNode(node) && nodeTypes.wildcard.isLoneWildcard(node);

/** `*:*` matches every document, so it does not depend on any field. */
const isMatchAll = (node: KueryNode): boolean =>
  nodeTypes.function.isNode(node) &&
  node.function === 'is' &&
  node.arguments.length === 2 &&
  node.arguments.every((argument) => isLoneWildcard(argument as KueryNode));

/** A term with no field searches every field, runtime fields included. */
const isFreeTextTerm = (node: KueryNode): boolean =>
  nodeTypes.function.isNode(node) &&
  node.function === 'is' &&
  nodeTypes.literal.isNode(node.arguments[0] as KueryNode) &&
  (node.arguments[0] as { value: unknown }).value === null &&
  !isLoneWildcard(node.arguments[1] as KueryNode);

const hasFreeTextTerm = (node: KueryNode): boolean =>
  isFreeTextTerm(node) ||
  (nodeTypes.function.isNode(node) &&
    ['and', 'or', 'not'].includes(node.function) &&
    node.arguments.some((argument) => hasFreeTextTerm(argument as KueryNode)));

const getKqlFieldSelectors = (node: KueryNode): string[] => {
  if (isMatchAll(node)) {
    return [];
  }
  if (nodeTypes.function.isNode(node) && ['and', 'or', 'not'].includes(node.function)) {
    return node.arguments.flatMap((argument) => getKqlFieldSelectors(argument as KueryNode));
  }
  return getKqlFieldNames(node);
};

/** Unparseable KQL or a field-less term yields undefined, which callers treat as "cannot verify". */
const getKqlFieldNamesOrUndefined = (queryText: string): string[] | undefined => {
  try {
    const ast = fromKueryExpression(queryText);
    return hasFreeTextTerm(ast) ? undefined : getKqlFieldSelectors(ast);
  } catch {
    return undefined;
  }
};

/** Field part of `field:value`; escaped characters are allowed, such as `runtime_\*`. */
const LUCENE_FIELD_SELECTOR = /(?:[^\s:()"\\]|\\.)+(?=:)/g;

/** Quoted values can contain `x:y`, which is not a field selector. */
const LUCENE_QUOTED_VALUE = /"(?:[^"\\]|\\.)*"/g;

/** `*:*` matches every document; it only counts as such when it is a clause on its own. */
const LUCENE_MATCH_ALL = /(^|[\s()+\-!])\*:\*(?=$|[\s()])/g;

const getLuceneFieldSelectors = (queryText: string): string[] =>
  (
    queryText
      .replace(LUCENE_QUOTED_VALUE, '""')
      .replace(LUCENE_MATCH_ALL, '$1')
      .match(LUCENE_FIELD_SELECTOR) ?? []
  ).map((token) => token.replace(/^[+\-!]+/, '').replace(/\\(.)/g, '$1'));

/**
 * KQL()/QSTR() run against index mappings, so filters on data-view-only fields would
 * silently match nothing. KQL field names come from the parser. Lucene has no parser, so
 * its `field:` selectors are read with a regex and matched like KQL ones, plus a plain
 * substring check.
 *
 * Known gap: a Lucene term with no field, such as `css` or `a OR css`, searches every
 * field, runtime fields included, and is not detected.
 */
export const queryUsesDataViewOnlyField = (
  query: Pick<Query, 'query' | 'language'> | undefined,
  indexPattern: IndexPattern
): boolean => {
  if (!query?.query) {
    return false;
  }
  const dataViewOnlyFieldNames = getDataViewOnlyFieldNames(indexPattern);
  if (dataViewOnlyFieldNames.length === 0) {
    return false;
  }
  const queryText = typeof query.query === 'string' ? query.query : JSON.stringify(query.query);
  if (query.language === 'kuery') {
    return (
      getKqlFieldNamesOrUndefined(queryText)?.some((selector) =>
        dataViewOnlyFieldNames.some((fieldName) => selectorMatchesField(selector, fieldName))
      ) ?? true
    );
  }
  const selectors = getLuceneFieldSelectors(queryText);
  return dataViewOnlyFieldNames.some(
    (fieldName) =>
      queryText.includes(fieldName) ||
      selectors.some((selector) => selectorMatchesField(selector, fieldName))
  );
};

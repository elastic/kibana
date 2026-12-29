/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { prepareKQLStringParam } from '../../../../common/utils/kql';
import { PREBUILT_RULE_ASSETS_SO_TYPE } from '../../../lib/detection_engine/prebuilt_rules/logic/rule_assets/prebuilt_rule_assets_type';
import { parentTechnique, type SearchTerms } from './score_rules';

const INSTALLED = 'alert.attributes';
const INSTALLABLE = PREBUILT_RULE_ASSETS_SO_TYPE;

/**
 * The part of a stemmed word the original always contains: the scorer turns "policies" into
 * "policy", and the rule text still says "policies".
 */
const stemPrefix = (word: string): string =>
  word.length > 3 && word.endsWith('y') ? word.slice(0, -1) : word;

const capitalize = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

const anyOf = (field: string, values: string[]): string[] =>
  values.length > 0 ? [`${field}: (${values.join(' OR ')})`] : [];

const contains = (words: string[]) => words.map((word) => `*${stemPrefix(word)}*`);

// Keyword values match case-sensitively, so each word goes in the three cases rule text uses.
const containsAnyCase = (words: string[]) =>
  words.flatMap((word) => {
    const prefix = stemPrefix(word);
    return [...new Set([prefix, prefix.toUpperCase(), capitalize(prefix)])].map(
      (value) => `*${value}*`
    );
  });

const techniqueClauses = (prefix: string, { related }: SearchTerms): string[] => {
  const ids = [...related];
  return [
    ...anyOf(
      `${prefix}.threat.technique.id`,
      ids.filter((id) => parentTechnique(id) === id).map(prepareKQLStringParam)
    ),
    ...anyOf(
      `${prefix}.threat.technique.subtechnique.id`,
      ids.filter((id) => parentTechnique(id) !== id).map(prepareKQLStringParam)
    ),
  ];
};

/**
 * A wide filter for installed rules: any search word inside the name, description, query, index
 * patterns or integrations, or a shared technique. The scorer then ranks what it returns.
 */
export const installedFilter = (terms: SearchTerms): string =>
  [
    ...anyOf(`${INSTALLED}.name`, contains(terms.words)),
    ...anyOf(`${INSTALLED}.params.description`, containsAnyCase(terms.words)),
    ...anyOf(`${INSTALLED}.params.query`, containsAnyCase(terms.words)),
    ...anyOf(`${INSTALLED}.params.index`, contains(terms.words)),
    ...anyOf(`${INSTALLED}.params.relatedIntegrations.package`, contains(terms.words)),
    ...techniqueClauses(`${INSTALLED}.params`, terms),
  ].join(' OR ');

/** The same filter for installable prebuilt rules, whose query is not searchable. */
export const installableFilter = (terms: SearchTerms): string =>
  [
    ...anyOf(`${INSTALLABLE}.name`, contains(terms.words)),
    ...anyOf(`${INSTALLABLE}.description`, contains(terms.words)),
    ...anyOf(`${INSTALLABLE}.index`, contains(terms.words)),
    ...anyOf(`${INSTALLABLE}.related_integrations.package`, contains(terms.words)),
    ...techniqueClauses(INSTALLABLE, terms),
  ].join(' OR ');

export const installedByIds = (ids: string[]): string =>
  `${INSTALLED}.params.ruleId: (${ids.map(prepareKQLStringParam).join(' OR ')})`;

export const installableByIds = (ids: string[]): string =>
  `${INSTALLABLE}.rule_id: (${ids.map(prepareKQLStringParam).join(' OR ')})`;

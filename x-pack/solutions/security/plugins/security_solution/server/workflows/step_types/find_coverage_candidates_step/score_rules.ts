/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RuleResponse } from '../../../../common/api/detection_engine/model/rule_schema';

const MAX_PHRASES = 3;
const MAX_TECHNIQUES = 3;
// Models often write the name after the id ("T1490 Inhibit System Recovery"); only the id matches.
const TECHNIQUE_ID = /^(AML\.)?T\d{4}(\.\d{3})?/i;
const SEPARATOR = /[^a-z0-9_.$-]+/;
const NAME_WEIGHT = 2;
const DISTINCT_BONUS = 3;
const TECHNIQUE_BONUS = 3;
const PARENT_TECHNIQUE_BONUS = 1.5;

// Words that appear in most rules or gaps and say nothing about the behavior.
const STOP_WORDS = new Set(
  (
    'the and for with from that this into via are was use used using user users process ' +
    'processes command commands execution exec file files rule rules detect detection detects ' +
    'attack attacker attackers malicious suspicious potential unusual new access activity event ' +
    'events system systems linux windows host hosts data log logs abuse abused'
  ).split(' ')
);

/** Lowercase words of three or more characters. Keeps `_`, `.`, `$` and `-` inside a word. */
export const tokenize = (text = ''): Set<string> =>
  new Set(
    text
      .toLowerCase()
      .split(SEPARATOR)
      .map((token) => token.replace(/^[.-]+|[.-]+$/g, ''))
      .filter((token) => token.length >= 3)
  );

export interface SearchTerms {
  /** Technique ids as given, which earn the full bonus. */
  techniques: Set<string>;
  /** Those ids and their parent techniques. */
  related: Set<string>;
  words: string[];
  /** Words of the single most distinctive term. */
  distinct: string[];
}

export const toSearchTerms = ({
  techniques,
  phrases,
  word,
}: {
  techniques?: string[] | null;
  phrases?: string[] | null;
  word?: string | null;
}): SearchTerms => {
  const ids = (techniques ?? [])
    .flatMap((text) => text.trim().match(TECHNIQUE_ID)?.[0].toUpperCase() ?? [])
    .slice(0, MAX_TECHNIQUES);
  const meaningful = (text?: string | null) =>
    [...tokenize(text ?? '')].filter((token) => !STOP_WORDS.has(token));
  return {
    techniques: new Set(ids),
    related: new Set(ids.flatMap((id) => [id, id.split('.')[0]])),
    words: [...new Set([...(phrases ?? []).slice(0, MAX_PHRASES), word].flatMap(meaningful))],
    distinct: meaningful(word),
  };
};

export const isEmpty = ({ related, words }: SearchTerms): boolean =>
  related.size === 0 && words.length === 0;

export const techniquesOf = ({ threat = [] }: Partial<RuleResponse>): string[] =>
  threat.flatMap(({ technique = [] }) =>
    technique.flatMap(({ id, subtechnique = [] }) => [id, ...subtechnique.map((sub) => sub.id)])
  );

interface Indexed {
  rule: RuleResponse;
  name: Set<string>;
  description: Set<string>;
  techniques: string[];
}

const queryOf = (rule: RuleResponse): string =>
  'query' in rule && typeof rule.query === 'string' ? rule.query : '';

/**
 * Scores rules against the search terms, and returns those with a score above 0, best first.
 * A word counts more when fewer rules contain it, and twice in the name. The distinctive word
 * and the technique add a fixed bonus. Scores rank candidates; they are not evidence of a match.
 */
export const scoreRules = (
  rules: RuleResponse[],
  terms: SearchTerms,
  corpus: RuleResponse[] = rules
): Array<{ rule: RuleResponse; score: number }> => {
  const documentFrequency = new Map<string, number>();
  for (const rule of corpus) {
    const words = new Set([
      ...tokenize(rule.name),
      ...tokenize(rule.description),
      ...tokenize(queryOf(rule)),
    ]);
    words.forEach((token) => documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1));
  }
  const rarity = (token: string) =>
    Math.log(corpus.length / (1 + (documentFrequency.get(token) ?? 0)));

  const indexed: Indexed[] = rules.map((rule) => ({
    rule,
    name: tokenize(rule.name),
    description: tokenize(rule.description),
    techniques: techniquesOf(rule),
  }));

  return indexed
    .map(({ rule, name, description, techniques }) => {
      const wordScore = terms.words.reduce(
        (sum, token) =>
          sum +
          (name.has(token)
            ? NAME_WEIGHT * rarity(token)
            : description.has(token)
              ? rarity(token)
              : 0),
        0
      );
      const distinct = terms.distinct.some((token) => name.has(token) || description.has(token));
      const technique = techniques.some((id) => terms.techniques.has(id))
        ? TECHNIQUE_BONUS
        : techniques.some((id) => terms.related.has(id))
          ? PARENT_TECHNIQUE_BONUS
          : 0;
      return { rule, score: wordScore + (distinct ? DISTINCT_BONUS : 0) + technique };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);
};

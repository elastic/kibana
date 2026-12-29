/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RuleResponse } from '../../../../common/api/detection_engine/model/rule_schema';

const MAX_PHRASES = 3;
const MAX_TECHNIQUES = 3;
// Keeps the rule filters within the routes' limits; a phrase is two or three words.
const MAX_TERM_WORDS = 6;
// Models often write the name after the id ("T1490 Inhibit System Recovery"); only the id matches.
const TECHNIQUE_ID = /^(AML\.)?T\d{4}(\.\d{3})?/i;
const SEPARATOR = /[^a-z0-9_.$-]+/;
const CAMEL = /(?<=[a-z0-9])(?=[A-Z])/g;
const PART = /[._-]+/;
const LETTERS = /^[a-z]+$/;
const SUFFIXES = ['ions', 'ion', 'ings', 'ing', 'ed', 'es', 's', 'e'];
const NAME_WEIGHT = 2;
const SOURCE_WEIGHT = 0.5;
const DISTINCT_BONUS = 3;
const PHRASE_BONUS = 2;
const TECHNIQUE_BONUS = 3;
const PARENT_TECHNIQUE_BONUS = 1.5;

// Words that appear in most rules or gaps and say nothing about the behavior. Not "access": it
// carries "access key" and "access token", and its rarity already keeps it from dominating.
const STOP_WORDS = new Set(
  (
    'the and for with from that this into via are was use used using user users process ' +
    'processes command commands execution exec file files rule rules detect detection detects ' +
    'attack attacker attackers malicious suspicious potential unusual new activity event ' +
    'events system systems linux windows host hosts data log logs abuse abused'
  ).split(' ')
);

/** Strips common English endings, so "deletion", "deleted" and "delete" all become "delet". */
export const stem = (word: string): string => {
  if (word.length <= 4 || !LETTERS.test(word)) {
    return word;
  }
  if (word.endsWith('sses')) {
    return word.slice(0, -2);
  }
  if (word.endsWith('ies')) {
    return `${word.slice(0, -3)}y`;
  }
  const suffix = SUFFIXES.find(
    (end) =>
      word.endsWith(end) &&
      word.length - end.length >= 3 &&
      !(end === 's' && /(ss|us|is)$/.test(word))
  );
  if (!suffix) {
    return word;
  }
  let base = word.slice(0, -suffix.length);
  if (/^(ing|ings|ed)$/.test(suffix) && base.length > 3 && /([^lsz])\1$/.test(base)) {
    base = base.slice(0, -1);
  }
  return base.length > 3 && base.endsWith('e') ? base.slice(0, -1) : base;
};

/**
 * Lowercase words of three or more characters. Keeps `_`, `.`, `$` and `-` inside a word and
 * adds the pieces between them and of camelCase words, so `CreateAccessKey` also gives `access`.
 */
const words = (text = ''): string[] =>
  `${text.replace(CAMEL, ' ')} ${text}`
    .toLowerCase()
    .split(SEPARATOR)
    .map((token) => token.replace(/^[.-]+|[.-]+$/g, ''))
    .flatMap((token) => [token, ...(PART.test(token) ? token.split(PART) : [])])
    .filter((token) => token.length >= 3);

export const tokenize = (text = ''): Set<string> => new Set(words(text).map(stem));

export interface SearchTerms {
  /** Technique ids as given, which earn the full bonus. */
  techniques: Set<string>;
  /** Those ids and their parent techniques. */
  related: Set<string>;
  words: string[];
  /** Words of each phrase that has two or more. */
  phrases: string[][];
  /** Words of the single most distinctive term. */
  distinct: string[];
}

/** `T1021` for `T1021.002`, `AML.T0051` for `AML.T0051.000`; a technique is its own parent. */
export const parentTechnique = (id: string): string => id.replace(/\.\d{3}$/, '');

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
    [
      ...new Set(
        words(text ?? '')
          .filter((token) => !STOP_WORDS.has(token))
          .map(stem)
      ),
    ].slice(0, MAX_TERM_WORDS);
  const phraseWords = (phrases ?? []).slice(0, MAX_PHRASES).map(meaningful);
  const distinct = meaningful(word);
  return {
    techniques: new Set(ids),
    related: new Set(ids.flatMap((id) => [id, parentTechnique(id)])),
    words: [...new Set([...phraseWords.flat(), ...distinct])],
    phrases: phraseWords.filter((phrase) => phrase.length >= 2),
    distinct,
  };
};

export const isEmpty = ({ related, words: terms }: SearchTerms): boolean =>
  related.size === 0 && terms.length === 0;

export const techniquesOf = ({ threat = [] }: Partial<RuleResponse>): string[] =>
  threat.flatMap(({ technique = [] }) =>
    technique.flatMap(({ id, subtechnique = [] }) => [id, ...subtechnique.map((sub) => sub.id)])
  );

const queryOf = (rule: RuleResponse): string =>
  'query' in rule && typeof rule.query === 'string' ? rule.query : '';

/** The query, index patterns and integrations: where a rule names the data it reads. */
const sourceOf = (rule: RuleResponse): string =>
  [
    queryOf(rule),
    ...('index' in rule && Array.isArray(rule.index) ? rule.index : []),
    ...(rule.related_integrations ?? []).map(({ package: name }) => name),
  ].join(' ');

/** How one rule matches the terms: a field weight per search word, and its fixed bonus. */
export interface RuleMatch {
  weights: number[];
  bonus: number;
}

/** Rules read, and how many contain each search word. */
export interface Corpus {
  size: number;
  counts: number[];
}

export const matchRule = (rule: RuleResponse, terms: SearchTerms): RuleMatch => {
  const name = tokenize(rule.name);
  const description = tokenize(rule.description);
  const source = tokenize(sourceOf(rule));
  const techniques = techniquesOf(rule);
  const weight = (token: string) =>
    name.has(token)
      ? NAME_WEIGHT
      : description.has(token)
        ? 1
        : source.has(token)
          ? SOURCE_WEIGHT
          : 0;
  const distinct = terms.distinct.some((token) => weight(token) > 0);
  const phrases = terms.phrases.filter((phrase) =>
    phrase.every((token) => name.has(token) || description.has(token))
  ).length;
  const technique = techniques.some((id) => terms.techniques.has(id))
    ? TECHNIQUE_BONUS
    : techniques.some((id) => terms.related.has(id))
      ? PARENT_TECHNIQUE_BONUS
      : 0;
  return {
    weights: terms.words.map(weight),
    bonus: (distinct ? DISTINCT_BONUS : 0) + phrases * PHRASE_BONUS + technique,
  };
};

export const toCorpus = (matches: RuleMatch[], terms: SearchTerms): Corpus => ({
  size: matches.length,
  counts: terms.words.map((_, index) => matches.filter(({ weights }) => weights[index] > 0).length),
});

/** A word counts more when fewer rules contain it. Scores rank candidates; they are not evidence. */
export const scoreMatch = ({ weights, bonus }: RuleMatch, { size, counts }: Corpus): number =>
  weights.reduce(
    // BM25's rarity: always above 0, so a word most rules share still counts a little.
    (sum, weight, index) =>
      sum + weight * Math.log(1 + (size - counts[index] + 0.5) / (counts[index] + 0.5)),
    bonus
  );

/**
 * Scores rules against the search terms, and returns those with a score above 0, best first:
 * a word counts twice in the name, half in the query, index patterns or integrations, and the
 * distinctive word, a whole phrase and the technique add a fixed bonus.
 */
export const scoreRules = (
  rules: RuleResponse[],
  terms: SearchTerms,
  corpus: RuleResponse[] = rules
): Array<{ rule: RuleResponse; score: number }> => {
  const stats = toCorpus(
    corpus.map((rule) => matchRule(rule, terms)),
    terms
  );
  return rules
    .map((rule) => ({ rule, score: scoreMatch(matchRule(rule, terms), stats) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);
};

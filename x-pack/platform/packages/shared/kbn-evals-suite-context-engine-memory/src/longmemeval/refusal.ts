/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const REFUSAL_PATTERNS: readonly RegExp[] = [
  /\bi (?:do not|don't|dont) (?:have|see|recall|know|find)\b/,
  /\bi (?:could not|couldn't|cannot|can't|was unable to|am unable to|wasn't able to) (?:find|locate|determine|recall|see)\b/,
  /\b(?:no|not any) (?:record|information|mention|details?|data|memory|memories)\b/,
  /\bnot (?:mentioned|available|specified|stated|provided)\b/,
  /\bnothing (?:in|about|stored|recorded)\b/,
  /\bcould you (?:remind|tell|clarify)\b/,
];

const normalize = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ');

/**
 * A guess, from the wording of an answer, that the agent declined to answer. It is a heuristic with
 * no model call: it misses a refusal worded in another way, and it flags a correct answer that
 * hedges ("though I don't have the exact date"). Read it next to the judge's verdict, and next to
 * the abstention flag, since a refusal is the right answer to an abstention question.
 */
export const looksLikeRefusal = (answer: string): boolean => {
  const text = normalize(answer);
  return REFUSAL_PATTERNS.some((pattern) => pattern.test(text));
};

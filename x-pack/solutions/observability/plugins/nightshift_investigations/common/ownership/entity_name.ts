/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Names as sources write them, made comparable: "Checkout API (prod)" in PagerDuty, the repository
 * "elastic/checkout-api" in GitHub and `checkout-api` in `service.name` are one service. Only for
 * matching: a stored name is never rewritten. Pure, shared by the server's weave and the UI.
 */

/** Environment words, dropped only at the start or end of a name or alone in brackets. */
export const ENVIRONMENT_MARKERS: ReadonlySet<string> = new Set([
  'prod',
  'prd',
  'production',
  'stg',
  'staging',
  'qa',
  'dev',
  'preprod',
  'eu',
  'us',
]);

/** Words that say what kind of thing it is, not which one; dropped when something is left. */
export const NOISE_WORDS: ReadonlySet<string> = new Set([
  'service',
  'services',
  'svc',
  'team',
  'squad',
  'the',
  'and',
]);

/** Names too generic to match on alone: two records called "api" are not the same thing. */
export const GENERIC_NAMES: ReadonlySet<string> = new Set([
  'api',
  'apis',
  'app',
  'apps',
  'admin',
  'backend',
  'client',
  'common',
  'core',
  'data',
  'default',
  'docs',
  'frontend',
  'infra',
  'infrastructure',
  'lib',
  'main',
  'platform',
  'server',
  'service',
  'shared',
  'tools',
  'ui',
  'utils',
  'web',
  'worker',
]);

/** A word shorter than this never makes a match on its own. */
export const MIN_MATCH_TOKEN_LENGTH = 4;

export interface NormalizedEntityName {
  /** The words joined by dashes: "checkout-api". Empty when nothing is left. */
  key: string;
  /** The words that are left, in order. */
  tokens: string[];
  /** The words with nothing between them: "checkoutapi", so "check-out" meets "checkout". */
  compact: string;
  /** What was ignored, for the reason a match gives. */
  ignored: { environments: string[]; org?: string; noise: string[] };
}

const fold = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

const words = (text: string) => text.split(/[^a-z0-9]+/).filter(Boolean);

const isEnvironment = (word: string) => ENVIRONMENT_MARKERS.has(word);

/** A word that can carry a match: long enough and not generic or noise. */
export const isSignificantToken = (token: string): boolean =>
  token.length >= MIN_MATCH_TOKEN_LENGTH &&
  !GENERIC_NAMES.has(token) &&
  !NOISE_WORDS.has(token) &&
  !ENVIRONMENT_MARKERS.has(token);

/** Only generic words (or very short ones): too vague to say two records are the same. */
export const isGenericName = (tokens: readonly string[]): boolean =>
  tokens.length === 0 || tokens.every((token) => GENERIC_NAMES.has(token) || token.length < 3);

export const normalizeEntityName = (name: string | undefined | null): NormalizedEntityName => {
  const ignored: NormalizedEntityName['ignored'] = { environments: [], noise: [] };
  let text = fold(name ?? '');
  // An org or owner prefix ("elastic/checkout-api"): a first part with no spaces before a slash.
  const org = text.match(/^([a-z0-9][a-z0-9._-]*)\/(?=[^\s/])/);
  if (org) {
    ignored.org = org[1];
    text = text.slice(org[0].length);
  }
  // "(prod)", "[staging]": an environment in brackets, wherever it is.
  text = text.replace(/[([{]([^)\]}]*)[)\]}]/g, (whole, inner: string) => {
    const inside = words(inner);
    if (inside.length > 0 && inside.every(isEnvironment)) {
      ignored.environments.push(...inside);
      return ' ';
    }
    return ` ${inner} `;
  });
  let tokens = words(text);
  // An environment only counts at the edges: "prod-checkout-api", "checkout-api-staging".
  while (tokens.length > 1 && isEnvironment(tokens[0])) {
    ignored.environments.push(tokens.shift()!);
  }
  while (tokens.length > 1 && isEnvironment(tokens[tokens.length - 1])) {
    ignored.environments.push(tokens.pop()!);
  }
  const meaningful = tokens.filter((token) => !NOISE_WORDS.has(token));
  if (meaningful.length > 0 && meaningful.length < tokens.length) {
    ignored.noise.push(...tokens.filter((token) => NOISE_WORDS.has(token)));
    tokens = meaningful;
  }
  return { key: tokens.join('-'), tokens, compact: tokens.join(''), ignored };
};

/** Strips the source a stored alias starts with: "PagerDuty: Checkout API" is "Checkout API". */
export const aliasName = (alias: string): string => alias.replace(/^[^:/]{1,40}:\s*/, '').trim();

/**
 * Why two names that normalise to the same key are the same, in plain words: "Names match after
 * ignoring prod, the org prefix and dash differences".
 */
export const exactMatchReason = (a: string, b: string): string => {
  const left = normalizeEntityName(a);
  const right = normalizeEntityName(b);
  const parts: string[] = [];
  const environments = [...new Set([...left.ignored.environments, ...right.ignored.environments])];
  if (environments.length > 0) {
    parts.push(environments.join('/'));
  }
  if (left.ignored.org || right.ignored.org) {
    parts.push('the org prefix');
  }
  const noise = [...new Set([...left.ignored.noise, ...right.ignored.noise])];
  if (noise.length > 0) {
    parts.push(`"${noise.join('", "')}"`);
  }
  if (/[A-Z]/.test(a + b) && a.trim() !== b.trim()) {
    parts.push('case');
  }
  const separators = (text: string) =>
    fold(text)
      .replace(/^[a-z0-9][a-z0-9._-]*\/(?=[^\s/])/, '')
      .replace(/[a-z0-9]+/g, '');
  if (separators(a) !== separators(b)) {
    parts.push('dash differences');
  }
  if (parts.length === 0) {
    return 'Names match';
  }
  const last = parts.pop()!;
  return `Names match after ignoring ${parts.length > 0 ? `${parts.join(', ')} and ` : ''}${last}`;
};

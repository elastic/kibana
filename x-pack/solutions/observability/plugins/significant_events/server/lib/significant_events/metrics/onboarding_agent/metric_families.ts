/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Groups field names into families by their leading tokens, split at dots and underscores alike.

const MAX_FAMILY_SIZE = 30;

interface Token {
  text: string;
  /** The separator after this token, empty for the last one. */
  separator: string;
}

const tokenize = (name: string): Token[] => {
  const tokens: Token[] = [];
  const pattern = /([^._]+)([._]?)/g;
  for (const [, text, separator] of name.toLowerCase().matchAll(pattern)) {
    tokens.push({ text, separator });
  }
  return tokens;
};

const prefixOf = (tokens: Token[], depth: number) =>
  tokens
    .slice(0, depth)
    .map(({ text, separator }, index) => (index < depth - 1 ? `${text}${separator}` : text))
    .join('') + (tokens.length > depth ? tokens[depth - 1].separator : '');

/**
 * Splits names into families of at most `maxSize` names where the names allow it: a family that is
 * too large splits on its next token. Flat names such as `a.b_c_d` and `a.b_c_e` share `a.b_c_*`.
 * Returns the family label (`prefix*`, or the name itself for a family of one) and its names.
 */
export const groupFamilies = (
  names: readonly string[],
  maxSize = MAX_FAMILY_SIZE
): Map<string, string[]> => {
  const families = new Map<string, string[]>();
  const visit = (members: Array<{ name: string; tokens: Token[] }>, depth: number) => {
    const groups = new Map<string, Array<{ name: string; tokens: Token[] }>>();
    for (const member of members) {
      const key = prefixOf(member.tokens, Math.min(depth, member.tokens.length));
      groups.set(key, [...(groups.get(key) ?? []), member]);
    }
    for (const [prefix, group] of groups) {
      const deeper = group.filter(({ tokens }) => tokens.length > depth);
      // Splitting into more than maxSize subfamilies only scatters the family; keep it whole.
      const subfamilies = new Set(
        deeper.map(({ tokens }) => prefixOf(tokens, Math.min(depth + 1, tokens.length)))
      ).size;
      if (group.length > maxSize && deeper.length > 1 && subfamilies <= maxSize) {
        const whole = group.filter(({ tokens }) => tokens.length <= depth);
        for (const { name } of whole) {
          families.set(name, [name]);
        }
        visit(deeper, depth + 1);
        continue;
      }
      const label =
        group.length === 1 && group[0].tokens.length <= depth ? group[0].name : `${prefix}*`;
      families.set(label, [...(families.get(label) ?? []), ...group.map(({ name }) => name)]);
    }
  };
  visit(
    names.map((name) => ({ name, tokens: tokenize(name) })),
    1
  );
  return families;
};

/** Whether a field belongs to a family label or prefix (`a.b_*`, `a.b_`, `a.b` all match `a.b_c`). */
export const matchesFamily = (name: string, family: string): boolean => {
  const prefix = family.replace(/\*$/, '').toLowerCase();
  const lower = name.toLowerCase();
  if (lower === prefix) {
    return true;
  }
  return /[._]$/.test(prefix)
    ? lower.startsWith(prefix)
    : lower.startsWith(`${prefix}.`) || lower.startsWith(`${prefix}_`);
};

/** The largest families of a set of metric names, with a count each. */
export const topFamilies = (names: readonly string[], limit: number) =>
  [...groupFamilies(names).entries()]
    .map(([family, members]) => ({ family, metrics: members.length }))
    .sort((left, right) => right.metrics - left.metrics)
    .slice(0, limit);

/** The next level below a family label: one entry per next token, with its name count. */
export const subfamilies = (names: readonly string[], family: string, limit: number) => {
  const depth = tokenize(family.replace(/[*._]+$/, '')).length + 1;
  const counts = new Map<string, number>();
  for (const name of names) {
    const tokens = tokenize(name);
    const label = tokens.length <= depth ? name.toLowerCase() : `${prefixOf(tokens, depth)}*`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, limit)
    .map(([label, count]) => ({ family: label, fields: count }));
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sha256 } from './canonical';
import type { PlannedRecord } from './render';

const PERSON_FIELDS = [
  'user.name',
  'user.email',
  'okta.actor.alternate_id',
  'github.actor',
  'kubernetes.audit.user.username',
];
const ADDRESS_FIELDS = ['source.ip', 'okta.client.ip', 'github.actor_ip'];
const NOT_A_PERSON = new Set(['root', 'admin', 'administrator', 'guest', 'system', 'anonymous']);

const FIRST_NAMES = [
  'adaeze',
  'bertil',
  'cosima',
  'dmitri',
  'esme',
  'fabian',
  'gwen',
  'henrik',
  'iris',
  'jorge',
  'kaito',
  'leyla',
  'matthias',
  'nia',
  'orla',
  'petra',
  'quincy',
  'ravi',
  'selma',
  'tomas',
  'ulrika',
  'viktor',
  'wanda',
  'xavier',
  'yara',
  'zeno',
  'anders',
  'blessing',
  'camille',
  'dario',
  'elena',
  'felix',
  'greta',
  'hassan',
  'ida',
  'jakob',
  'kira',
  'lucas',
  'mira',
  'nils',
];
const LAST_NAMES = [
  'abara',
  'berglund',
  'castellan',
  'dvorak',
  'eriksen',
  'falkner',
  'gundersen',
  'hartmann',
  'ivanov',
  'jansen',
  'krol',
  'lefevre',
  'marchetti',
  'nowak',
  'ohlsson',
  'pereira',
  'quist',
  'rosenthal',
  'salazar',
  'thorsen',
  'urban',
  'varga',
  'wojcik',
  'yilmaz',
  'zielinski',
  'aalto',
  'brandao',
  'cerny',
  'dahl',
  'engel',
  'forsberg',
  'grimaldi',
  'holm',
  'iwasaki',
  'jovanovic',
  'kessler',
  'lund',
  'moreno',
  'nakagawa',
  'oyelaran',
];

type Style = 'initial_dash' | 'initial_dot' | 'initial_joined' | 'first_dot_last';

const STYLES: Array<[Style, RegExp]> = [
  ['initial_dash', /^([a-z])-([a-z]{3,})$/],
  ['initial_dot', /^([a-z])\.([a-z]{3,})$/],
  ['first_dot_last', /^([a-z]{3,})\.([a-z]{3,})$/],
  ['initial_joined', /^([a-z])([a-z]{3,})$/],
];

const styleOf = (token: string): Style | undefined =>
  NOT_A_PERSON.has(token) ? undefined : STYLES.find(([, pattern]) => pattern.test(token))?.[0];

const titleCase = (word: string): string => word[0].toUpperCase() + word.slice(1);

const unitOf = (key: string): number => parseInt(sha256(key).slice(0, 8), 16);

const walk = (value: unknown, visit: (text: string) => string): unknown => {
  if (typeof value === 'string') return visit(value);
  if (Array.isArray(value)) return value.map((item) => walk(item, visit));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        walk(item, visit),
      ])
    );
  }
  return value;
};

const collect = (entries: PlannedRecord[], fields: string[]): Set<string> => {
  const found = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === 'string' && value) found.add(value);
    if (Array.isArray(value)) value.forEach(add);
  };
  for (const entry of entries) {
    for (const field of fields) add(entry.fields[field]);
    for (const event of entry.events) for (const field of fields) add(event[field]);
  }
  return found;
};

const personTokensOf = (entries: PlannedRecord[]): string[] =>
  [
    ...new Set(
      [...collect(entries, PERSON_FIELDS)].map((value) => value.split('@')[0]).filter(styleOf)
    ),
  ].sort();

const renamesOf = (tokens: string[], contentSeed: string): Map<string, string> => {
  const used = new Set(tokens);
  const renames = new Map<string, string>();
  for (const token of tokens) {
    const style = styleOf(token) as Style;
    let attempt = 0;
    let first: string;
    let last: string;
    let next: string;
    do {
      const digest = unitOf(`${contentSeed}|${token}|${attempt}`);
      first = FIRST_NAMES[digest % FIRST_NAMES.length];
      last = LAST_NAMES[Math.floor(digest / FIRST_NAMES.length) % LAST_NAMES.length];
      const initial = first[0];
      next =
        style === 'initial_dash'
          ? `${initial}-${last}`
          : style === 'initial_dot'
            ? `${initial}.${last}`
            : style === 'initial_joined'
              ? `${initial}${last}`
              : `${first}.${last}`;
      attempt += 1;
    } while (used.has(next));
    used.add(next);
    renames.set(token, next);
    if (style === 'first_dot_last') {
      const [oldFirst, oldLast] = token.split('.');
      renames.set(
        `${titleCase(oldFirst)} ${titleCase(oldLast)}`,
        `${titleCase(first)} ${titleCase(last)}`
      );
    }
  }
  return renames;
};

const addressRenamesOf = (entries: PlannedRecord[], contentSeed: string): Map<string, string> => {
  const addresses = [...collect(entries, ADDRESS_FIELDS)].filter((value) =>
    /^\d+\.\d+\.\d+\.\d+$/.test(value)
  );
  const prefixes = [...new Set(addresses.map((value) => value.split('.').slice(0, 3).join('.')))];
  const renames = new Map<string, string>();
  for (const prefix of prefixes) {
    const order = Array.from({ length: 254 }, (_, at) => at + 1).sort(
      (a, b) => unitOf(`${contentSeed}|${prefix}|${a}`) - unitOf(`${contentSeed}|${prefix}|${b}`)
    );
    order.forEach((to, at) => renames.set(`${prefix}.${at + 1}`, `${prefix}.${to}`));
  }
  return new Map([...renames].filter(([from]) => addresses.includes(from)));
};

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const reseedContent = (entries: PlannedRecord[], contentSeed: string): PlannedRecord[] => {
  const renames = new Map([
    ...renamesOf(personTokensOf(entries), contentSeed),
    ...addressRenamesOf(entries, contentSeed),
  ]);
  if (renames.size === 0) return entries;
  const pattern = new RegExp(
    `(?<![A-Za-z0-9._-])(${[...renames.keys()]
      .sort((a, b) => b.length - a.length)
      .map(escaped)
      .join('|')})(?![A-Za-z0-9_-])(?!\\.[A-Za-z0-9])`,
    'g'
  );
  const rewrite = (text: string): string =>
    text.replace(pattern, (match) => renames.get(match) ?? match);
  return entries.map((entry) => ({
    ...entry,
    fields: walk(entry.fields, rewrite) as PlannedRecord['fields'],
    events: walk(entry.events, rewrite) as PlannedRecord['events'],
    ...(entry.attribution === undefined ? {} : { attribution: rewrite(entry.attribution) }),
    ...(entry.enrichment === undefined
      ? {}
      : { enrichment: walk(entry.enrichment, rewrite) as PlannedRecord['enrichment'] }),
  }));
};

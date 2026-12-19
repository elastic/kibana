/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { byText } from '../../../shared/common/values';
import type { Area, Entry, Sign } from './change_entry';
import { DEFAULT_NAMES_SHOWN, MAX_VARIANTS_NAMED, SIGN_WORDS } from './change_entry';

// How a parameter's location is written, so that it is not mistaken for a part of a body.
const PARAMETER_LOCATION = /^(query|header|path|cookie) parameter$/;

// The location of a parameter comes before what changed about it.
const byLocationFirst = (a: string, b: string): number =>
  Number(PARAMETER_LOCATION.test(b)) - Number(PARAMETER_LOCATION.test(a)) || byText(a, b);

/** Lines of a diff that are always shown whole. */
export interface FixedPart {
  readonly kind: 'fixed';
  readonly lines: readonly string[];
  /** How many changes the lines stand for. */
  readonly count: number;
}

/**
 * A list of fields, of which `shown` are written out.
 * Each is the lines of the diff for one field: a line, or for a field that changed its type the
 * line it had and the line it has.
 */
export interface ListPart {
  readonly kind: 'list';
  readonly sign: Sign;
  readonly items: ReadonlyArray<readonly string[]>;
  /** What the fields are, for the line that counts the ones left out. */
  readonly moreLabel: string;
  /** How many changes each item stands for, when one can stand for several (`×2`). */
  readonly weights?: readonly number[];
  shown: number;
}

export type ChangePart = FixedPart | ListPart;

/** The changes in one place (response, request, …): a heading and the parts of its diff block. */
export interface ChangeArea {
  readonly heading: string;
  readonly parts: readonly ChangePart[];
}

interface Field {
  readonly name: string;
  readonly type?: string;
  readonly typeBefore?: string;
  readonly details: Set<string>;
}

// `+ a`, or `entity: + a` for a part of the field; those of the same prefix are one list.
const LISTED_DETAIL = /^((?:[^\s:]+: )?[+-] )(.+)$/;

/**
 * What changed about a field, for the brackets after it: the values and variants that were added or
 * removed, from all the changes of the field, are one list of their names.
 */
const detailsOf = (details: ReadonlySet<string>): string[] => {
  const listed = new Map<string, Set<string>>();
  const plain: string[] = [];
  for (const detail of details) {
    const match = LISTED_DETAIL.exec(detail);
    if (match === null) {
      plain.push(detail);
    } else {
      const names = listed.get(match[1]) ?? new Set<string>();
      match[2].split(', ').forEach((name) => names.add(name));
      listed.set(match[1], names);
    }
  }
  return [
    ...plain,
    ...[...listed].map(([prefix, names]) => {
      const sorted = [...names].sort(byText);
      const more = sorted.length - MAX_VARIANTS_NAMED;
      return `${prefix}${sorted.slice(0, MAX_VARIANTS_NAMED).join(', ')}${
        more > 0 ? ` and ${more} more` : ''
      }`;
    }),
  ].sort(byLocationFirst);
};

/** A field's name and type, then in brackets what changed about it. */
const lineOf = ({ name, type, details }: Field): string => {
  const brackets = detailsOf(details);
  return `${name}${type === undefined ? '' : `: ${type}`}${
    brackets.length > 0 ? ` (${brackets.join(', ')})` : ''
  }`;
};

// What is told by the two lines of a field that changed its type: not said again in brackets.
const isTypeChange = (detail: string): boolean =>
  /^(was |[+-] |now nullable$|no longer nullable$)/.test(detail);

/** The lines of a field: what it was and what it is when its type changed, else one line. */
const linesOf = (sign: Sign, field: Field): string[] => {
  const { name, type, typeBefore } = field;
  if (sign === '!' && type !== undefined && typeBefore !== undefined && type !== typeBefore) {
    // A type cut short may not show the value or variant that changed, so that is kept.
    const cut = type.includes('…') || typeBefore.includes('…');
    const details = new Set(
      [...field.details].filter((detail) => !isTypeChange(detail) || (cut && /^[+-] /.test(detail)))
    );
    return [`- ${name}: ${typeBefore}`, `+ ${lineOf({ name, type, details })}`];
  }
  return [`${sign} ${lineOf(field)}`];
};

export const listPart = (area: Area, sign: Sign, entries: readonly Entry[]): ListPart => {
  // A field that several changes are about is one item, with all their details.
  const fields = new Map<string, Field>();
  for (const { name, type, typeBefore, details } of entries) {
    // Fields of the same name and type, wherever they sit, are one item; parameters of the same
    // name in different locations are not.
    const location = details.find((detail) => PARAMETER_LOCATION.test(detail)) ?? '';
    const key = `${name}\u0000${location}\u0000${typeBefore ?? ''}\u0000${type ?? ''}`;
    const field: Field = fields.get(key) ?? { name, type, typeBefore, details: new Set<string>() };
    details.forEach((detail) => field.details.add(detail));
    fields.set(key, field);
  }
  const items = [...fields.values()]
    .sort(
      (a, b) =>
        byText(a.name, b.name) ||
        byText(a.type ?? '', b.type ?? '') ||
        byText([...a.details].sort(byText).join(), [...b.details].sort(byText).join())
    )
    .map((field) => linesOf(sign, field));
  return {
    kind: 'list',
    sign,
    items,
    moreLabel: SIGN_WORDS[sign],
    shown: Math.min(items.length, DEFAULT_NAMES_SHOWN),
  };
};

/** The lines of a part of a diff block. */
// A line break in a vendor's value would end the diff line, and a line of backticks the block.
const oneLine = (line: string): string => line.replace(/\r\n|\r|\n/g, '\\n');

/** The changes the items of a list from `from` on stand for. */
const weightOf = ({ items, weights }: ListPart, from: number): number =>
  weights === undefined
    ? items.length - from
    : weights.slice(from).reduce((total, weight) => total + weight, 0);

export const partLines = (part: ChangePart): string[] => {
  if (part.kind === 'fixed') {
    return part.lines.map(oneLine);
  }
  const more = weightOf(part, part.shown);
  return [
    ...part.items.slice(0, part.shown).flat().map(oneLine),
    ...(more > 0 ? [`  … and ${more} more ${part.moreLabel}`] : []),
  ];
};

/** The lines of an area: its bold heading, then one diff block with the lines of its parts. */
export const areaLines = ({ heading, parts }: ChangeArea): string[] => [
  heading,
  '```diff',
  ...parts.flatMap(partLines),
  '```',
  '',
];

/**
 * How many distinct changes an area lists, whatever the names shown: a field is one change, however
 * many media types or paths through a shared schema `oasdiff` reported it for.
 */
export const countChanges = ({ parts }: ChangeArea): number =>
  parts.reduce((total, part) => total + (part.kind === 'list' ? weightOf(part, 0) : part.count), 0);

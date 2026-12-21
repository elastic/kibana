/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Compares what a connector action accepts with what the vendor accepts, in one direction: the
 * connector may be stricter than the vendor, never looser. A looser input lets an agent produce
 * a request the vendor rejects, which the recording never shows when the generated or fixture
 * value happens to be valid.
 */

import type { JsonObject } from '../../emulator/schema/json_tree';
import { isRecord } from '../../emulator/schema/schema_walk';

export interface StrictnessGap {
  /**
   * The keyword the vendor constrains and the connector doesn't match, e.g. `format`, or `anyOf`
   * when the vendor offers several shapes and the connector restates none of them.
   */
  readonly keyword: string;
  /** The vendor's constraint, printed. */
  readonly vendor: string;
  /** What the connector declares, printed, or `nothing` when it declares no such constraint. */
  readonly connector: string;
}

type JsonSchema = JsonObject;

const NOTHING = 'nothing';

/**
 * Formats the validator enforces. OpenAPI's own numeric and binary formats (`int32`, `int64`,
 * `byte`, `binary`, `float`, `double`, `password`) describe an encoding rather than a value a
 * connector input could restate, so a connector is not asked to repeat them.
 */
const CHECKED_FORMATS = new Set([
  'date',
  'date-time',
  'duration',
  'email',
  'hostname',
  'idn-email',
  'idn-hostname',
  'ipv4',
  'ipv6',
  'iri',
  'iri-reference',
  'json-pointer',
  'regex',
  'relative-json-pointer',
  'time',
  'uri',
  'uri-reference',
  'uri-template',
  'uuid',
]);

const numberAt = (schema: JsonSchema, keyword: string): number | undefined => {
  const value = schema[keyword];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
};

const stringAt = (schema: JsonSchema, keyword: string): string | undefined => {
  const value = schema[keyword];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
};

const enumAt = (schema: JsonSchema): readonly unknown[] | undefined =>
  Array.isArray(schema.enum) ? schema.enum : undefined;

/**
 * A pattern built only of anchors and wildcards, such as `.+` or `^.*$`. It describes no shape,
 * so the vendor's asks nothing an author could act on, and the connector's restates nothing.
 */
const isWildcard = (pattern: string) => /^[\^$.*+()\s]*$/.test(pattern);

/** The schema's `pattern`, unless it is a wildcard that constrains nothing. */
const shapingPattern = (schema: JsonSchema): string | undefined => {
  const pattern = stringAt(schema, 'pattern');
  return pattern === undefined || isWildcard(pattern) ? undefined : pattern;
};

const typesOf = (schema: JsonSchema): string[] => {
  const { type } = schema;
  if (typeof type === 'string') return [type];
  return Array.isArray(type)
    ? type.filter((entry): entry is string => typeof entry === 'string')
    : [];
};

/** A branch that only accepts `null`, as OpenAPI 3.1 and zod both spell the nullable half. */
const isNullOnly = (schema: JsonSchema): boolean => {
  const types = typesOf(schema);
  return types.length > 0 && types.every((type) => type === 'null');
};

/**
 * The branches a union offers, without the ones that only accept `null`: whether an input may be
 * null is not what this compares, and a null branch would otherwise match anything.
 */
const branchesOf = (schema: JsonSchema): JsonSchema[] => {
  for (const key of ['anyOf', 'oneOf'] as const) {
    const branches = schema[key];
    if (Array.isArray(branches)) {
      const schemas = branches.filter(isRecord);
      const valued = schemas.filter((branch) => !isNullOnly(branch));
      if (valued.length > 0) {
        return valued;
      }
    }
  }
  return [schema];
};

/** `allOf` parts constrain the same value, so their keywords are merged before comparing. */
const flattened = (schema: JsonSchema): JsonSchema => {
  const parts = Array.isArray(schema.allOf) ? schema.allOf.filter(isRecord) : [];
  if (parts.length === 0) {
    return schema;
  }
  const merged: JsonSchema = { ...schema };
  delete merged.allOf;
  for (const part of parts) {
    Object.assign(merged, flattened(part));
  }
  return merged;
};

interface Bound {
  readonly value: number;
  readonly exclusive: boolean;
}

type Side = 'upper' | 'lower';

const KEYWORDS: Record<Side, { inclusive: string; exclusive: string }> = {
  upper: { inclusive: 'maximum', exclusive: 'exclusiveMaximum' },
  lower: { inclusive: 'minimum', exclusive: 'exclusiveMinimum' },
};

/** Whether `left` admits fewer values than `right` on that side. */
const tighter = (side: Side, left: Bound, right: Bound): boolean =>
  left.value === right.value
    ? left.exclusive && !right.exclusive
    : side === 'upper'
      ? left.value < right.value
      : left.value > right.value;

/**
 * The tightest numeric bound a schema spells on one side. OpenAPI 3.0 marks `maximum` exclusive
 * with `exclusiveMaximum: true`; 3.1 and zod give `exclusiveMaximum` the value. An integer's
 * exclusive bound is read as the inclusive one next to it, so zod's `.positive()`
 * (`exclusiveMinimum: 0`) matches a vendor's `minimum: 1`.
 */
const boundOf = (schema: JsonSchema, side: Side): Bound | undefined => {
  const keywords = KEYWORDS[side];
  const inclusive = numberAt(schema, keywords.inclusive);
  const exclusive = numberAt(schema, keywords.exclusive);
  const candidates: Bound[] = [
    ...(inclusive === undefined
      ? []
      : [{ value: inclusive, exclusive: schema[keywords.exclusive] === true }]),
    ...(exclusive === undefined ? [] : [{ value: exclusive, exclusive: true }]),
  ].map((bound) =>
    bound.exclusive && typesOf(schema).includes('integer')
      ? { value: side === 'upper' ? bound.value - 1 : bound.value + 1, exclusive: false }
      : bound
  );
  return candidates.reduce<Bound | undefined>(
    (best, bound) => (best === undefined || tighter(side, bound, best) ? bound : best),
    undefined
  );
};

const printBound = ({ value, exclusive }: Bound): string =>
  exclusive ? `${value} (exclusive)` : `${value}`;

/** Whether a value lies outside a bound. */
const outside = (side: Side, bound: Bound, value: number): boolean =>
  side === 'upper'
    ? value > bound.value || (bound.exclusive && value === bound.value)
    : value < bound.value || (bound.exclusive && value === bound.value);

/**
 * A numeric bound the connector must not be looser than. A `minimum` of 0 rules out negatives,
 * so unlike a length floor of 0 it still counts.
 */
const boundGap = (
  side: Side,
  vendor: JsonSchema,
  connector: JsonSchema
): StrictnessGap | undefined => {
  const wanted = boundOf(vendor, side);
  if (wanted === undefined) {
    return undefined;
  }
  const keyword = KEYWORDS[side].inclusive;
  const declared = boundOf(connector, side);
  if (declared === undefined) {
    return { keyword, vendor: printBound(wanted), connector: NOTHING };
  }
  return tighter(side, wanted, declared)
    ? { keyword, vendor: printBound(wanted), connector: printBound(declared) }
    : undefined;
};

const print = (value: unknown): string =>
  typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value));

/** A size ceiling the connector must not exceed: `maxLength`, `maxItems`. */
const ceilingGap = (
  keyword: string,
  vendor: number | undefined,
  connector: number | undefined
): StrictnessGap | undefined => {
  if (vendor === undefined) {
    return undefined;
  }
  if (connector === undefined) {
    return { keyword, vendor: `${vendor}`, connector: NOTHING };
  }
  return connector > vendor
    ? { keyword, vendor: `${vendor}`, connector: `${connector}` }
    : undefined;
};

/** A size floor the connector must not fall below: `minLength`, `minItems`. 0 allows everything. */
const floorGap = (
  keyword: string,
  vendor: number | undefined,
  connector: number | undefined
): StrictnessGap | undefined => {
  if (vendor === undefined || vendor === 0) {
    return undefined;
  }
  if (connector === undefined) {
    return { keyword, vendor: `${vendor}`, connector: NOTHING };
  }
  return connector < vendor
    ? { keyword, vendor: `${vendor}`, connector: `${connector}` }
    : undefined;
};

/**
 * The connector's `minLength`, or 1 when its `pattern` refuses the empty string, as an
 * anchored GUID pattern does: that already keeps it within a vendor's `minLength` of 1.
 */
const connectorMinLength = (connector: JsonSchema): number | undefined => {
  const declared = numberAt(connector, 'minLength');
  const pattern = stringAt(connector, 'pattern');
  if (pattern === undefined || (declared !== undefined && declared >= 1)) {
    return declared;
  }
  try {
    return new RegExp(pattern, 'u').test('') ? declared : 1;
  } catch {
    return declared;
  }
};

const formatGap = (vendor: JsonSchema, connector: JsonSchema): StrictnessGap | undefined => {
  const wanted = stringAt(vendor, 'format');
  if (wanted === undefined || !CHECKED_FORMATS.has(wanted)) {
    return undefined;
  }
  const declared = stringAt(connector, 'format');
  if (declared === wanted) {
    return undefined;
  }
  // A `pattern` can enforce the same shape as a format, so a connector that has one is trusted.
  if (shapingPattern(connector) !== undefined) {
    return undefined;
  }
  return { keyword: 'format', vendor: wanted, connector: declared ?? NOTHING };
};

/**
 * Whether one regex accepts everything another does can't be decided in general, and a connector
 * often restates the vendor's shape differently on purpose: Trello takes a comma-separated list
 * of the ids a vendor parameter describes one at a time. So a connector that constrains the
 * shape at all is left to review, and only one that constrains it not at all is reported.
 */
const patternGap = (vendor: JsonSchema, connector: JsonSchema): StrictnessGap | undefined => {
  const wanted = shapingPattern(vendor);
  if (
    wanted === undefined ||
    shapingPattern(connector) !== undefined ||
    stringAt(connector, 'format') !== undefined
  ) {
    return undefined;
  }
  return { keyword: 'pattern', vendor: wanted, connector: NOTHING };
};

/** A vendor enum the connector, which has no fixed values of its own here, doesn't restate. */
const enumGap = (vendor: JsonSchema): StrictnessGap | undefined => {
  const allowed = enumAt(vendor);
  return allowed === undefined
    ? undefined
    : { keyword: 'enum', vendor: print(allowed), connector: NOTHING };
};

/** The kind of value a schema describes, with `integer` counted as a number and `null` left out. */
const kindOf = (schema: JsonSchema): string | undefined => {
  const named = typesOf(schema)
    .filter((type) => type !== 'null')
    .map((type) => (type === 'integer' ? 'number' : type));
  return new Set(named).size === 1 ? named[0] : undefined;
};

/**
 * Whether the two schemas describe the same kind of value. When they don't, the handler converts
 * the input on its way out, as CloudWatch's does from an ISO timestamp to epoch milliseconds,
 * and the vendor's rules say nothing about what the input may be.
 */
const sameKind = (vendor: JsonSchema, connector: JsonSchema): boolean => {
  const wanted = kindOf(vendor);
  const declared = kindOf(connector);
  return wanted === undefined || declared === undefined || wanted === declared;
};

/**
 * The vendor rules a fixed set of values breaks. An enum is the tightest an input can be, so it
 * is judged by what it allows rather than by which keywords it repeats: MISP's attribute types
 * are an enum of short names, and asking them to restate a `maxLength` of 100 says nothing.
 */
const gapsForValues = (vendor: JsonSchema, values: readonly unknown[]): StrictnessGap[] => {
  const strings = values.filter((value): value is string => typeof value === 'string');
  const numbers = values.filter((value): value is number => typeof value === 'number');
  const breaks = (broken: readonly unknown[], keyword: string, vendorText: string) =>
    broken.length === 0
      ? undefined
      : { keyword, vendor: vendorText, connector: print(broken.map(print)) };

  const maxLength = numberAt(vendor, 'maxLength');
  const minLength = numberAt(vendor, 'minLength');
  const pattern = shapingPattern(vendor);
  const allowed = enumAt(vendor);
  const upper = boundOf(vendor, 'upper');
  const lower = boundOf(vendor, 'lower');
  const matcher = (() => {
    if (pattern === undefined) {
      return undefined;
    }
    try {
      return new RegExp(pattern, 'u');
    } catch {
      try {
        return new RegExp(pattern);
      } catch {
        return undefined;
      }
    }
  })();

  return [
    maxLength === undefined
      ? undefined
      : breaks(
          strings.filter((value) => value.length > maxLength),
          'maxLength',
          `${maxLength}`
        ),
    minLength === undefined
      ? undefined
      : breaks(
          strings.filter((value) => value.length < minLength),
          'minLength',
          `${minLength}`
        ),
    matcher === undefined
      ? undefined
      : breaks(
          strings.filter((value) => !matcher.test(value)),
          'pattern',
          matcher.source
        ),
    allowed === undefined
      ? undefined
      : breaks(
          values.filter((value) => !allowed.includes(value)),
          'enum',
          print(allowed)
        ),
    upper === undefined
      ? undefined
      : breaks(
          numbers.filter((value) => outside('upper', upper, value)),
          'maximum',
          printBound(upper)
        ),
    lower === undefined
      ? undefined
      : breaks(
          numbers.filter((value) => outside('lower', lower, value)),
          'minimum',
          printBound(lower)
        ),
  ].filter((gap): gap is StrictnessGap => gap !== undefined);
};

const gapsBetween = (vendor: JsonSchema, connector: JsonSchema): StrictnessGap[] => {
  if (!sameKind(vendor, connector)) {
    return [];
  }
  const fixed = enumAt(connector) ?? ('const' in connector ? [connector.const] : undefined);
  if (fixed !== undefined) {
    return gapsForValues(vendor, fixed);
  }
  const gaps: Array<StrictnessGap | undefined> = [
    formatGap(vendor, connector),
    patternGap(vendor, connector),
    enumGap(vendor),
    ceilingGap('maxLength', numberAt(vendor, 'maxLength'), numberAt(connector, 'maxLength')),
    floorGap('minLength', numberAt(vendor, 'minLength'), connectorMinLength(connector)),
    boundGap('upper', vendor, connector),
    boundGap('lower', vendor, connector),
    ceilingGap('maxItems', numberAt(vendor, 'maxItems'), numberAt(connector, 'maxItems')),
    floorGap('minItems', numberAt(vendor, 'minItems'), numberAt(connector, 'minItems')),
  ];
  return gaps.filter((gap): gap is StrictnessGap => gap !== undefined);
};

/** One vendor branch's gaps as a single shape, e.g. `format uuid and maxLength 36`. */
const describeBranch = (gaps: readonly StrictnessGap[]): string =>
  gaps.map(({ keyword, vendor }) => `${keyword} ${vendor}`).join(' and ');

/**
 * The ways the connector's schema is looser than the vendor's. Empty when the connector is at
 * least as strict, which is all the rule asks: it may be stricter.
 *
 * A union on either side is read as its widest reading, so a gap is reported only when it holds
 * however the value is taken. When the vendor offers several shapes and the connector restates
 * none of them, the one gap names them all, so an author doesn't tighten the input to just one.
 */
export const compareInputStrictness = (
  vendorSchema: unknown,
  connectorSchema: unknown
): StrictnessGap[] => {
  if (!isRecord(vendorSchema) || !isRecord(connectorSchema)) {
    return [];
  }
  const connectorBranches = branchesOf(flattened(connectorSchema)).map(flattened);
  const allVendorBranches = branchesOf(flattened(vendorSchema)).map(flattened);
  // A vendor branch of another kind (a number where the input is a string) is a shape the
  // connector doesn't send, so it can't be the one the input is written for.
  const comparable = allVendorBranches.filter((vendor) =>
    connectorBranches.some((connector) => sameKind(vendor, connector))
  );
  const vendorBranches = comparable.length > 0 ? comparable : allVendorBranches;
  // The connector is loose only where every one of its branches is.
  const perVendorBranch = vendorBranches.map((vendor) => {
    const perConnectorBranch = connectorBranches.map((connector) => gapsBetween(vendor, connector));
    const sharedKeywords = perConnectorBranch.reduce<string[]>(
      (shared, gaps) => shared.filter((keyword) => gaps.some((gap) => gap.keyword === keyword)),
      [...new Set(perConnectorBranch.flatMap((gaps) => gaps.map(({ keyword }) => keyword)))]
    );
    return perConnectorBranch[0].filter(({ keyword }) => sharedKeywords.includes(keyword));
  });
  // The vendor accepts a value any of its branches accepts, so the input is fine when it fits one.
  if (perVendorBranch.some((gaps) => gaps.length === 0)) {
    return [];
  }
  if (perVendorBranch.length === 1) {
    return perVendorBranch[0];
  }
  return [
    {
      keyword: 'anyOf',
      vendor: perVendorBranch.map(describeBranch).join(' | '),
      connector: [...new Set(perVendorBranch.flat().map(({ connector }) => connector))].join(', '),
    },
  ];
};

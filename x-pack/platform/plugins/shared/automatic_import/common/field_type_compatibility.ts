/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const SUPPORTED_FIELD_TYPES = [
  'keyword',
  'constant_keyword',
  'wildcard',
  'text',
  'match_only_text',
  'byte',
  'short',
  // No `integer`: Fleet installs package `integer` fields as `long`.
  'long',
  'unsigned_long',
  'half_float',
  'float',
  'double',
  'date',
  'date_nanos',
  'boolean',
  'ip',
  'version',
] as const;

export type SupportedFieldType = (typeof SUPPORTED_FIELD_TYPES)[number];

export const MAX_FIELD_TYPE_OVERRIDES = 1000;
export const MAX_FIELD_NAME_LENGTH = 1024;
export const MAX_FIELD_TYPE_LENGTH = 1024;
/** Maximum length of the edits request's `ingest_pipeline` string. Must match the API schema. */
export const APPLY_DATA_STREAM_EDITS_MAX_PIPELINE_LENGTH = 4 * 1024 * 1024;

/**
 * Maximum byte size of a data stream edits request body, used as the route `body.maxBytes`.
 * Fits the largest request the API schema accepts: once JSON-encoded as UTF-8, each character of
 * valid text takes at most 3 bytes, so a 4 MiB pipeline plus 1000 field type changes is about 18 MB.
 */
export const APPLY_DATA_STREAM_EDITS_MAX_REQUEST_BYTES = 20 * 1024 * 1024;

export const isSupportedFieldType = (type: string): type is SupportedFieldType =>
  SUPPORTED_FIELD_TYPES.some((supportedType) => supportedType === type);

export type FieldTypeIssue =
  | 'object_value'
  | 'multiple_constant_values'
  | 'out_of_range'
  | 'negative_value'
  | 'not_numeric'
  | 'not_integer'
  | 'not_boolean'
  | 'not_ip'
  | 'not_date';

export interface FieldTypeCompatibility {
  status: 'compatible' | 'certain_failure';
  issue?: FieldTypeIssue;
  /** Documents that have the reported issue. */
  failingDocuments: number;
  /** Documents that have a value for the field. */
  totalDocuments: number;
}

type ValueIssue = FieldTypeIssue | undefined;

const INTEGER_RANGES: Readonly<Record<string, readonly [bigint, bigint]>> = {
  byte: [-128n, 127n],
  short: [-32768n, 32767n],
  integer: [-2147483648n, 2147483647n],
  long: [-(2n ** 63n), 2n ** 63n - 1n],
};

const UNSIGNED_LONG_MAX = 2n ** 64n - 1n;

const FLOAT_MAXIMUMS: Readonly<Record<string, number>> = {
  half_float: 65504,
  float: 3.4028234663852886e38,
  double: Number.MAX_VALUE,
};

const IPV4_PATTERN = /^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const IPV6_GROUP_PATTERN = /^[0-9a-fA-F]{1,4}$/;

/** Counts the 16-bit groups of one side of `::`, or returns undefined when one is invalid. */
const countIpv6Groups = (part: string, allowIpv4Tail: boolean): number | undefined => {
  if (part === '') return 0;
  const groups = part.split(':');
  const last = groups[groups.length - 1];
  const hasIpv4Tail = allowIpv4Tail && IPV4_PATTERN.test(last);
  const hexGroups = hasIpv4Tail ? groups.slice(0, -1) : groups;
  if (!hexGroups.every((group) => IPV6_GROUP_PATTERN.test(group))) return undefined;
  return hexGroups.length + (hasIpv4Tail ? 2 : 0);
};

const isIpv6 = (value: string): boolean => {
  const [address, zone] = value.split('%');
  if (zone !== undefined && !/^[\w.]+$/.test(zone)) return false;
  const halves = address.split('::');
  if (halves.length > 2) return false;
  if (halves.length === 1) return countIpv6Groups(address, true) === 8;
  const head = countIpv6Groups(halves[0], false);
  const tail = countIpv6Groups(halves[1], true);
  return head !== undefined && tail !== undefined && head + tail < 8;
};

const isIp = (value: string): boolean =>
  IPV4_PATTERN.test(value) || (value.includes(':') && isIpv6(value));

// The default date mapping format: `strict_date_optional_time||epoch_millis`.
const STRICT_DATE_OPTIONAL_TIME_PATTERN =
  /^\d{4}(-\d{2}(-\d{2}(T\d{2}(:\d{2}(:\d{2}([.,]\d{1,9})?)?)?(Z|[+-]\d{2}(:?\d{2})?)?)?)?)?$/;
const EPOCH_MILLIS_PATTERN = /^-?\d+(\.\d+)?$/;

const DATE_PARTS_PATTERN =
  /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:T(\d{2})(?::(\d{2})(?::(\d{2}))?)?)?)?)?/;

// A UTC offset after the time, such as `+05:30`. Offsets range from -18:00 to +18:00.
const OFFSET_PATTERN = /T.*[+-](\d{2}):?(\d{2})?$/;

const hasValidOffset = (value: string): boolean => {
  const [, hours, minutes = '00'] = OFFSET_PATTERN.exec(value) ?? [];
  if (hours === undefined) return true;
  const totalMinutes = Number(hours) * 60 + Number(minutes);
  return Number(minutes) < 60 && totalMinutes <= 18 * 60;
};

/** Checks that the month, day, and time exist, for example rejecting `2024-02-30`. */
const hasValidDateParts = (value: string): boolean => {
  const [, year, month = '01', day = '01', hour = '00', minute = '00', second = '00'] =
    DATE_PARTS_PATTERN.exec(value) ?? [];
  if (year === undefined) return false;
  const monthNumber = Number(month);
  if (monthNumber < 1 || monthNumber > 12) return false;
  const daysInMonth = new Date(Date.UTC(Number(year), monthNumber, 0)).getUTCDate();
  const dayNumber = Number(day);
  return (
    dayNumber >= 1 &&
    dayNumber <= daysInMonth &&
    Number(hour) < 24 &&
    Number(minute) < 60 &&
    Number(second) < 60 &&
    hasValidOffset(value)
  );
};

const isDate = (value: unknown): boolean => {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'string') return false;
  if (EPOCH_MILLIS_PATTERN.test(value)) return true;
  return STRICT_DATE_OPTIONAL_TIME_PATTERN.test(value) && hasValidDateParts(value);
};

// `date_nanos` stores nanoseconds since the epoch in a long: 1970 through 2262-04-11.
const DATE_NANOS_MAX_MILLIS = 9223372036854;

const isInDateNanosRange = (value: unknown): boolean => {
  const millis =
    typeof value === 'number' || EPOCH_MILLIS_PATTERN.test(String(value))
      ? Number(value)
      : Date.parse(String(value));
  return millis >= 0 && millis <= DATE_NANOS_MAX_MILLIS;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const HEX_INTEGER_PATTERN = /^(-?)0x([0-9a-fA-F]+)$/;
const DECIMAL_NUMBER_PATTERN = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;

// The `convert` processor also reads `0x` hexadecimal whole numbers. Mappings don't.
const toInteger = (value: unknown, allowHex = false): bigint | undefined => {
  if (typeof value === 'number') return Number.isInteger(value) ? BigInt(value) : undefined;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (/^[+-]?\d+$/.test(trimmed)) return BigInt(trimmed);
  if (!allowHex) return undefined;
  const [, sign, digits] = HEX_INTEGER_PATTERN.exec(trimmed) ?? [];
  if (digits === undefined) return undefined;
  const magnitude = BigInt(`0x${digits}`);
  return sign ? -magnitude : magnitude;
};

const toNumber = (value: unknown, allowHex = false): number | undefined => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  if (HEX_INTEGER_PATTERN.test(value.trim())) {
    return allowHex ? Number(toInteger(value, true)) : undefined;
  }
  // `Number` also reads `0b` binary and `0o` octal strings, which numeric mappings reject.
  if (!DECIMAL_NUMBER_PATTERN.test(value.trim())) return undefined;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) ? parsed : undefined;
};

// An integer mapping truncates decimals, so their whole part has to fit the range.
const toTruncatedInteger = (value: unknown, allowHex: boolean): bigint | undefined => {
  const integer = toInteger(value, allowHex);
  if (integer !== undefined) return integer;
  const number = toNumber(value, allowHex);
  return number === undefined ? undefined : BigInt(Math.trunc(number));
};

// The `convert` processor parses decimal or `0x` hexadecimal whole numbers, without surrounding
// spaces. The mapping is more lenient: it trims values and truncates decimals.
const INTEGER_CONVERT_PATTERN = /^([+-]?\d+|-?0x[0-9a-fA-F]+)$/;

const isIntegerConvertValue = (value: unknown): boolean => {
  if (typeof value === 'number') return Number.isInteger(value);
  return typeof value === 'string' && INTEGER_CONVERT_PATTERN.test(value);
};

const BOOLEAN_CONVERT_PATTERN = /^(true|false)$/i;

const isBooleanValue = (value: unknown, isConverted: boolean): boolean => {
  if (typeof value === 'boolean') return true;
  // The `convert` processor ignores case but rejects an empty string. The mapping is the reverse.
  if (isConverted) return typeof value === 'string' && BOOLEAN_CONVERT_PATTERN.test(value);
  return value === 'true' || value === 'false' || value === '';
};

const isNumericType = (type: string): boolean =>
  type in INTEGER_RANGES || type === 'unsigned_long' || type in FLOAT_MAXIMUMS;

/** Checks a value going into a numeric field type. */
const findNumericIssue = (type: string, value: unknown, isConverted: boolean): ValueIssue => {
  if (toNumber(value, isConverted) === undefined) return 'not_numeric';

  if (type in INTEGER_RANGES) {
    if (isConverted && !isIntegerConvertValue(value)) return 'not_integer';
    const integer = toTruncatedInteger(value, isConverted);
    if (integer === undefined) return undefined;
    const [minimum, maximum] = INTEGER_RANGES[type];
    return integer < minimum || integer > maximum ? 'out_of_range' : undefined;
  }

  if (type === 'unsigned_long') {
    const integer = toTruncatedInteger(value, isConverted);
    if (integer === undefined) return undefined;
    if (integer < 0n) return 'negative_value';
    return integer > UNSIGNED_LONG_MAX ? 'out_of_range' : undefined;
  }

  return Math.abs(Number(value)) > FLOAT_MAXIMUMS[type] ? 'out_of_range' : undefined;
};

const findValueIssue = (type: string, value: unknown, isConverted: boolean): ValueIssue => {
  if (isPlainObject(value)) return 'object_value';
  if (isNumericType(type)) return findNumericIssue(type, value, isConverted);

  if (type === 'boolean') {
    return isBooleanValue(value, isConverted) ? undefined : 'not_boolean';
  }

  if (type === 'ip') {
    return typeof value === 'string' && isIp(value) ? undefined : 'not_ip';
  }

  if (type === 'date' || type === 'date_nanos') {
    if (!isDate(value)) return 'not_date';
    return type === 'date_nanos' && !isInDateNanosRange(value) ? 'out_of_range' : undefined;
  }

  return undefined;
};

const getPopulatedValues = (documentValue: unknown): unknown[] => {
  const values = Array.isArray(documentValue) ? documentValue.flat(Infinity) : [documentValue];
  return values.filter((value) => value !== undefined && value !== null);
};

/**
 * Predicts whether sample values will definitely fail to index as the given field type. Only
 * clear failures (objects, out-of-range numbers, a non-constant `constant_keyword`) are reported.
 * `documentValues` holds one entry per sample document (a value, an array of values, or undefined).
 * Set `isConverted` when a generated `convert` processor changes the values before indexing.
 */
export const getFieldTypeCompatibility = (
  type: string,
  documentValues: readonly unknown[],
  { isConverted = false }: { isConverted?: boolean } = {}
): FieldTypeCompatibility => {
  const populatedDocuments = documentValues
    .map(getPopulatedValues)
    .filter((values) => values.length > 0);
  const totalDocuments = populatedDocuments.length;

  const documentIssues = populatedDocuments.map((values) => {
    for (const value of values) {
      const issue = findValueIssue(type, value, isConverted);
      if (issue) return issue;
    }
    return undefined;
  });
  const issue = documentIssues.find(Boolean);
  if (issue) {
    return {
      status: 'certain_failure',
      issue,
      failingDocuments: documentIssues.filter(Boolean).length,
      totalDocuments,
    };
  }

  if (type === 'constant_keyword' && totalDocuments > 0) {
    const [firstValue] = populatedDocuments[0].map(String);
    const failingDocuments = populatedDocuments.filter((values) =>
      values.some((value) => String(value) !== firstValue)
    ).length;
    if (failingDocuments > 0) {
      return {
        status: 'certain_failure',
        issue: 'multiple_constant_values',
        failingDocuments,
        totalDocuments,
      };
    }
  }

  return { status: 'compatible', failingDocuments: 0, totalDocuments };
};

const readPath = (value: unknown, segments: readonly string[], index: number): unknown => {
  if (index === segments.length) return value;

  if (Array.isArray(value)) {
    const values = value.flatMap((element) => {
      const elementValue = readPath(element, segments, index);
      if (elementValue === undefined) return [];
      return Array.isArray(elementValue) ? elementValue : [elementValue];
    });
    return values.length > 0 ? values : undefined;
  }

  if (!isPlainObject(value)) return undefined;

  for (let end = segments.length; end > index; end -= 1) {
    const candidate = segments.slice(index, end).join('.');
    if (Object.prototype.hasOwnProperty.call(value, candidate)) {
      return readPath(value[candidate], segments, end);
    }
  }
  return undefined;
};

/**
 * Reads a field from a document by its flattened name, supporting nested objects, keys that
 * themselves contain dots, and arrays of objects (whose values are collected into one array).
 */
export const getFieldValue = (document: Record<string, unknown>, fieldName: string): unknown => {
  if (Object.prototype.hasOwnProperty.call(document, fieldName)) {
    return document[fieldName];
  }

  return readPath(document, fieldName.split('.'), 0);
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Random } from '../random';
import type { FieldScalar, FieldValue, GeneratorSpec, WeightedValue } from './spec';

/** Produces a field's value for an item dated `timestampMs`. */
export type ValueGenerator = (timestampMs: number) => FieldValue;

const DEFAULT_STRING_LENGTH = 8;
const MAX_DEFAULT_ARRAY_LENGTH = 3;
const ALPHANUMERIC = 'abcdefghijklmnopqrstuvwxyz0123456789';

const randomInt = (min: number, max: number, random: Random): number =>
  min + Math.floor(random() * (max - min + 1));

const randomHex = (length: number, random: Random): string =>
  Array.from({ length }, () => Math.floor(random() * 16).toString(16)).join('');

const isWeighted = (
  candidate: WeightedValue
): candidate is { value: FieldScalar; weight?: number } =>
  typeof candidate === 'object' && candidate !== null;

const createPicker = (candidates: readonly WeightedValue[], random: Random): ValueGenerator => {
  const options = candidates.map((candidate) =>
    isWeighted(candidate)
      ? { value: candidate.value, weight: candidate.weight ?? 1 }
      : { value: candidate, weight: 1 }
  );
  const totalWeight = options.reduce((total, { weight }) => total + weight, 0);

  return () => {
    let remaining = random() * totalWeight;
    for (const { value, weight } of options) {
      remaining -= weight;
      if (remaining < 0) {
        return value;
      }
    }
    return options[options.length - 1].value;
  };
};

const createStringGenerator = (
  { prefix = '', cardinality, length = DEFAULT_STRING_LENGTH }: GeneratorSpec,
  random: Random
): ValueGenerator => {
  if (cardinality !== undefined) {
    // A fixed population, like user ids: the same values come back again and again.
    const digits = String(cardinality - 1).length;
    return () => `${prefix}${String(randomInt(0, cardinality - 1, random)).padStart(digits, '0')}`;
  }
  return () =>
    prefix +
    Array.from({ length }, () => ALPHANUMERIC[randomInt(0, ALPHANUMERIC.length - 1, random)]).join(
      ''
    );
};

const randomIp = (random: Random): string => {
  // Public-looking unicast addresses: no loopback, multicast or reserved first octet.
  const first = randomInt(11, 223, random);
  return [
    first === 127 ? 128 : first,
    randomInt(0, 255, random),
    randomInt(0, 255, random),
    randomInt(1, 254, random),
  ].join('.');
};

const randomUuid = (random: Random): string =>
  [
    randomHex(8, random),
    randomHex(4, random),
    // Version 4, variant 1: what `crypto.randomUUID` produces.
    `4${randomHex(3, random)}`,
    `${'89ab'[randomInt(0, 3, random)]}${randomHex(3, random)}`,
    randomHex(12, random),
  ].join('-');

const formatTimestamp = (timestampMs: number, format: GeneratorSpec['format']): FieldValue => {
  if (format === 'epoch_millis') {
    return Math.round(timestampMs);
  }
  if (format === 'epoch_seconds') {
    return Math.floor(timestampMs / 1000);
  }
  return new Date(timestampMs).toISOString();
};

/** Creates the function that produces a field's values as its spec describes. */
export const createValueGenerator = (spec: GeneratorSpec, random: Random): ValueGenerator => {
  const { type, value, values } = spec;
  if (value !== undefined) {
    return () => value;
  }
  if (values !== undefined) {
    return createPicker(values, random);
  }

  switch (type) {
    case 'int': {
      const { min = 0, max = 100 } = spec;
      return () => randomInt(Math.ceil(min), Math.floor(max), random);
    }
    case 'double': {
      const { min = 0, max = 1 } = spec;
      return () => Number((min + random() * (max - min)).toFixed(4));
    }
    case 'bool':
      return () => random() < 0.5;
    case 'ip':
      return () => randomIp(random);
    case 'uuid':
      return () => randomUuid(random);
    case 'timestamp':
      return (timestampMs) => formatTimestamp(timestampMs, spec.format);
    case 'array': {
      const generateItem = createValueGenerator(spec.of ?? { type: 'string' }, random);
      return (timestampMs) =>
        Array.from({ length: spec.length ?? randomInt(1, MAX_DEFAULT_ARRAY_LENGTH, random) }, () =>
          generateItem(timestampMs)
        );
    }
    case 'object': {
      const members = (spec.fields ?? []).map(
        ({ name, ...member }) => [name, createValueGenerator(member, random)] as const
      );
      return (timestampMs) =>
        Object.fromEntries(members.map(([name, generate]) => [name, generate(timestampMs)]));
    }
    default:
      return createStringGenerator(spec, random);
  }
};

/**
 * Whether a field has few enough values to be a metric dimension. A generated address or id
 * on a metric would start a new time series with every data point, which no instrumented
 * application does; a constant, a list of values or a boolean is what metric attributes are.
 */
export const isMetricDimension = ({ type, value, values }: GeneratorSpec): boolean =>
  values !== undefined || (value !== undefined && typeof value !== 'object') || type === 'bool';

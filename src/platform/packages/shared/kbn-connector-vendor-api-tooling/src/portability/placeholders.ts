/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DeclarativeSchema, SampleHint } from './schema_to_declarative';

/** A whole sampled value (an array or a free-form object) and the input it came from. */
export interface SampledObject {
  readonly value: unknown;
  readonly templatePath: string;
}

export interface SampleMode {
  /** Leave out the optional fields. */
  readonly requiredOnly: boolean;
  /** The one boolean that is false; every other boolean is true. */
  readonly falseAt?: string;
  /** The one enum with another value than its first. */
  readonly enumAt?: { readonly templatePath: string; readonly value: unknown };
  /** The one input with other placeholders, and other enum values, than the other runs give it. */
  readonly changedAt?: string;
}

/** Unique placeholder values for the inputs and config of a run, and the template each stands for. */
export class Placeholders {
  readonly byToken = new Map<string | number, string>();
  counter = 0;
  /** Make strings of digits, for handlers that check the shape of what they get. */
  digits = false;
  pattern: RegExp | undefined;

  /**
   * A unique string for a field, shaped as its format or pattern asks, so a handler that checks it
   * still runs: kbnph…q by default.
   */
  string(templatePath: string, hint: SampleHint = {}): string {
    this.counter += 1;
    const n = this.counter;
    const hex = n.toString(16).padStart(12, '0');
    let token: string;
    if (hint.format === 'uri') {
      // Only the whole URL is a token, so a handler that takes it apart leaves a kbnph…q behind.
      token = `https://kbnph${n.toString(36)}q.example.com`;
    } else if (hint.format === 'email') {
      token = `kbnph${n.toString(36)}q@example.com`;
    } else if (hint.format === 'uuid' || hint.format === 'guid') {
      token = `00000000-0000-4000-8000-${hex}`;
    } else if (hint.format === 'ipv4') {
      token = `10.${Math.floor(n / 65536) % 256}.${Math.floor(n / 256) % 256}.${n % 256}`;
    } else if (hint.format === 'ipv6') {
      token = `fd00::${n.toString(16)}`;
    } else if (hint.format === 'date-time') {
      token = `2001-02-03T04:05:06.${String(n % 1000).padStart(3, '0')}Z`;
    } else if (hint.format === 'date') {
      token = `${1900 + (n % 99)}-02-03`;
    } else if (
      this.digits ||
      (typeof hint.pattern === 'string' && /^\^?(\\d|\[0-9\])/.test(hint.pattern))
    ) {
      token = `88${String(n).padStart(5, '0')}`;
    } else {
      token = `kbnph${n.toString(36)}q`;
    }
    this.byToken.set(token, templatePath);
    return token;
  }

  /** The placeholders whose template path `keep` accepts. */
  only(keep: (templatePath: string) => boolean): Placeholders {
    const kept = new Placeholders();
    for (const [token, templatePath] of this.byToken) {
      if (keep(templatePath)) {
        kept.byToken.set(token, templatePath);
      }
    }
    return kept;
  }

  /** A unique number for a field, within its bounds and other than its default. */
  number(templatePath: string, schema: Partial<DeclarativeSchema> = {}): number {
    this.counter += 1;
    let value = 7_300_000 + this.counter;
    const { minimum = -Infinity, maximum = Infinity } = schema;
    if (value > maximum || value < minimum) {
      const high = Number.isFinite(maximum) ? maximum : minimum + 1000;
      value = high;
      while (value >= minimum && (this.byToken.has(value) || value === schema.default)) {
        value--;
      }
      if (value < minimum) {
        value = high;
      }
    }
    this.byToken.set(value, templatePath);
    return value;
  }
}

// Keeps the placeholders of a changed input apart from those of the run it is in.
const CHANGED_OFFSET = 5000;

/** The value of an enum every run gives, except the ones that try its other values. */
export const enumSampleOf = (values: readonly unknown[]): unknown =>
  values.find((candidate) => typeof candidate === 'string') ?? values[0];

/** The schema with each enum reversed, so a sample of it takes another value. */
const lastEnumsFirst = (schema: DeclarativeSchema): DeclarativeSchema => ({
  ...schema,
  ...(schema.enum && { enum: [...schema.enum].reverse() }),
  ...(schema.items && { items: lastEnumsFirst(schema.items) }),
  ...(schema.properties && {
    properties: Object.fromEntries(
      Object.entries(schema.properties).map(([name, property]) => [name, lastEnumsFirst(property)])
    ),
  }),
});

/**
 * A value for a declarative schema, made of placeholders: booleans are true, except the one at
 * `mode.falseAt`, and optional fields are left out when `mode.requiredOnly`. The whole values it
 * makes are added to `objects`.
 */
export const sample = (
  schema: DeclarativeSchema,
  templatePath: string,
  placeholders: Placeholders,
  mode: SampleMode,
  objects: SampledObject[]
): unknown => {
  if (mode.changedAt === templatePath) {
    // Made as always first, so the other inputs get the placeholders they have in every run.
    sample(schema, templatePath, placeholders, { ...mode, changedAt: undefined }, objects);
    const others = new Placeholders();
    others.counter = placeholders.counter + CHANGED_OFFSET;
    others.digits = placeholders.digits;
    // A number within bounds then takes another value than any so far.
    placeholders.byToken.forEach((path, token) => others.byToken.set(token, path));
    return sample(lastEnumsFirst(schema), templatePath, others, { requiredOnly: false }, []);
  }
  if (Array.isArray(schema.enum)) {
    // A handler may branch on an enum, so it gets one of its values. Further runs give it the others.
    return mode.enumAt?.templatePath === templatePath
      ? mode.enumAt.value
      : enumSampleOf(schema.enum);
  }
  switch (schema.type) {
    case 'string':
      return placeholders.string(
        templatePath,
        schema.format === 'uri' ? { format: 'uri' } : schema.sampleHint
      );
    case 'integer':
    case 'number':
      return placeholders.number(templatePath, schema);
    case 'boolean':
      return mode.falseAt !== templatePath;
    case 'array': {
      const items = [0, 1].map(() =>
        schema.items
          ? sample(schema.items, `${templatePath}[]`, placeholders, mode, objects)
          : placeholders.string(`${templatePath}[]`)
      );
      objects.push({ value: items, templatePath });
      return items;
    }
    case 'object': {
      const properties = schema.properties ?? {};
      if (Object.keys(properties).length === 0) {
        const value = {
          [placeholders.string(`${templatePath}{}`)]: placeholders.string(`${templatePath}{}`),
        };
        objects.push({ value, templatePath });
        return value;
      }
      const value: Record<string, unknown> = {};
      // Every field gets its placeholders, so each run makes the same ones in the same order.
      for (const [name, property] of Object.entries(properties)) {
        const sampled = sample(property, `${templatePath}.${name}`, placeholders, mode, objects);
        if (!mode.requiredOnly || (schema.required ?? []).includes(name)) {
          value[name] = sampled;
        } else if (property.default !== undefined) {
          value[name] = property.default;
        }
      }
      objects.push({ value, templatePath });
      return value;
    }
    default:
      return placeholders.string(templatePath);
  }
};

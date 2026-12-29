/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import type { ActionDefinition, ConnectorSpec } from '../connector_spec';

/**
 * An input whose format or pattern restates the vendor's, with values the vendor takes and values
 * it doesn't. A pattern copied from a vendor spec can reject what the vendor actually accepts (a
 * slug where the spec names a UUID, a SQL wildcard in a filter), which handler tests that skip the
 * schema never show.
 */
export interface InputFormat {
  readonly field: string;
  /** The actions to check, where others of the connector give the same name to another field. */
  readonly actions?: readonly string[];
  readonly accepts: readonly unknown[];
  readonly rejects: readonly unknown[];
}

const hasField = (input: ActionDefinition['input'], field: string): boolean => {
  if (input === undefined) {
    return false;
  }
  const schema = z.toJSONSchema(input, { io: 'input', unrepresentable: 'any' }) as {
    properties?: Record<string, unknown>;
  };
  return schema.properties?.[field] !== undefined;
};

/**
 * The issues an input raises at the field, or at an element of it when the field is an array,
 * leaving out those for the fields it doesn't give.
 */
const issuesAt = (input: ActionDefinition['input'], field: string, value: unknown) =>
  input
    ?.safeParse({ [field]: value })
    .error?.issues.filter(
      ({ path }) => path[0] === field && path.slice(1).every((key) => typeof key === 'number')
    ) ?? [];

/**
 * Checks each format on every action of the connector whose input has the field, so a connector's
 * own test file owns its rows and no shared test needs touching when a connector is added.
 */
export const describeInputFormats = (
  spec: ConnectorSpec,
  formats: readonly InputFormat[]
): void => {
  describe(`${spec.metadata.id} input formats`, () => {
    describe.each(formats)('$field', ({ field, actions: named, accepts, rejects }) => {
      const actions = Object.entries(spec.actions ?? {}).filter(
        ([name, { input }]) =>
          (named === undefined || named.includes(name)) && hasField(input, field)
      );

      it('belongs to the actions it names, or to at least one action of the connector', () => {
        const names = actions.map(([name]) => name);
        if (named === undefined) {
          expect(names).not.toEqual([]);
        } else {
          expect(names).toEqual(named);
        }
      });

      it.each(accepts.map((value) => [value]))('takes %j', (value) => {
        for (const [name, { input }] of actions) {
          expect({ action: name, issues: issuesAt(input, field, value) }).toEqual({
            action: name,
            issues: [],
          });
        }
      });

      if (rejects.length > 0) {
        it.each(rejects.map((value) => [value]))('rejects %j', (value) => {
          for (const [name, { input }] of actions) {
            expect({ action: name, rejected: issuesAt(input, field, value).length > 0 }).toEqual({
              action: name,
              rejected: true,
            });
          }
        });
      }
    });
  });
};

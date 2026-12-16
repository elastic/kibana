/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { compareInputStrictness } from './compare_input_strictness';

const keywords = (vendor: unknown, connector: unknown) =>
  compareInputStrictness(vendor, connector).map(({ keyword }) => keyword);

describe('compareInputStrictness', () => {
  describe('format', () => {
    it('reports an input that declares no format where the vendor requires one', () => {
      expect(
        compareInputStrictness({ type: 'string', format: 'uuid' }, { type: 'string' })
      ).toEqual([{ keyword: 'format', vendor: 'uuid', connector: 'nothing' }]);
    });

    it('accepts an input that declares the same format', () => {
      expect(
        compareInputStrictness(
          { type: 'string', format: 'uuid' },
          { type: 'string', format: 'uuid' }
        )
      ).toEqual([]);
    });

    it('accepts an input that enforces the shape with a pattern instead', () => {
      expect(
        compareInputStrictness(
          { type: 'string', format: 'uuid' },
          { type: 'string', pattern: '^[0-9a-f-]{36}$' }
        )
      ).toEqual([]);
    });

    it('accepts an input that lists the values it allows', () => {
      expect(
        compareInputStrictness({ type: 'string', format: 'date' }, { enum: ['2026-11-17'] })
      ).toEqual([]);
    });

    it('ignores the OpenAPI encodings a connector input cannot restate', () => {
      expect(
        compareInputStrictness({ type: 'integer', format: 'int64' }, { type: 'integer' })
      ).toEqual([]);
    });

    it('reports a format the input declares differently', () => {
      expect(
        compareInputStrictness(
          { type: 'string', format: 'date-time' },
          { type: 'string', format: 'date' }
        )
      ).toEqual([{ keyword: 'format', vendor: 'date-time', connector: 'date' }]);
    });
  });

  describe('pattern', () => {
    it('reports an input with no pattern where the vendor has one', () => {
      expect(
        compareInputStrictness({ type: 'string', pattern: '^[0-9a-f]{24}$' }, { type: 'string' })
      ).toEqual([{ keyword: 'pattern', vendor: '^[0-9a-f]{24}$', connector: 'nothing' }]);
    });

    it('accepts the same pattern', () => {
      const schema = { type: 'string', pattern: '^[0-9a-f]{24}$' };
      expect(compareInputStrictness(schema, { ...schema })).toEqual([]);
    });

    it('ignores a pattern that is only wildcards, which describes no shape', () => {
      for (const pattern of ['.+', '.*', '^.*$', '^.+$']) {
        expect(compareInputStrictness({ type: 'string', pattern }, { type: 'string' })).toEqual([]);
      }
    });

    it('leaves a differently spelled pattern to review', () => {
      expect(
        compareInputStrictness(
          { type: 'string', pattern: '^[0-9a-f]{24}$' },
          { type: 'string', pattern: '^[0-9a-f]{24}(,[0-9a-f]{24})*$' }
        )
      ).toEqual([]);
    });

    it("doesn't take an input's wildcard pattern for a shape", () => {
      expect(
        compareInputStrictness(
          { type: 'string', format: 'uuid' },
          { type: 'string', pattern: '.*' }
        )
      ).toEqual([{ keyword: 'format', vendor: 'uuid', connector: 'nothing' }]);
      expect(
        compareInputStrictness(
          { type: 'string', pattern: '^[0-9a-f]{24}$' },
          { type: 'string', pattern: '^.+$' }
        )
      ).toEqual([{ keyword: 'pattern', vendor: '^[0-9a-f]{24}$', connector: 'nothing' }]);
    });
  });

  describe('enum', () => {
    it('reports a value the vendor does not allow', () => {
      expect(
        compareInputStrictness({ enum: ['open', 'closed'] }, { enum: ['open', 'merged'] })
      ).toEqual([{ keyword: 'enum', vendor: '["open","closed"]', connector: '["merged"]' }]);
    });

    it('accepts a subset', () => {
      expect(compareInputStrictness({ enum: ['open', 'closed'] }, { enum: ['open'] })).toEqual([]);
    });

    it('accepts a const the vendor allows', () => {
      expect(compareInputStrictness({ enum: ['open', 'closed'] }, { const: 'open' })).toEqual([]);
    });

    it('reports an unconstrained input', () => {
      expect(keywords({ enum: ['open', 'closed'] }, { type: 'string' })).toEqual(['enum']);
    });
  });

  describe('bounds', () => {
    it('reports an input with no ceiling', () => {
      expect(
        compareInputStrictness({ type: 'integer', maximum: 100 }, { type: 'integer' })
      ).toEqual([{ keyword: 'maximum', vendor: '100', connector: 'nothing' }]);
    });

    it('reports a ceiling above the vendor', () => {
      expect(
        compareInputStrictness(
          { type: 'integer', maximum: 100 },
          { type: 'integer', maximum: 1000 }
        )
      ).toEqual([{ keyword: 'maximum', vendor: '100', connector: '1000' }]);
    });

    it('accepts a ceiling at or below the vendor', () => {
      expect(
        compareInputStrictness({ type: 'integer', maximum: 100 }, { type: 'integer', maximum: 50 })
      ).toEqual([]);
    });

    it('reports a floor below the vendor', () => {
      expect(
        compareInputStrictness({ type: 'integer', minimum: 1 }, { type: 'integer', minimum: 0 })
      ).toEqual([{ keyword: 'minimum', vendor: '1', connector: '0' }]);
    });

    it("reads an integer's exclusive bound as the inclusive one next to it", () => {
      expect(
        compareInputStrictness(
          { type: 'integer', exclusiveMaximum: 100 },
          { type: 'integer', maximum: 150 }
        )
      ).toEqual([{ keyword: 'maximum', vendor: '99', connector: '150' }]);
      expect(
        compareInputStrictness(
          { type: 'integer', minimum: 1 },
          { type: 'integer', exclusiveMinimum: 0 }
        )
      ).toEqual([]);
    });

    it("reports an inclusive bound at a number's exclusive one", () => {
      expect(
        compareInputStrictness(
          { type: 'number', exclusiveMaximum: 10 },
          { type: 'number', maximum: 10 }
        )
      ).toEqual([{ keyword: 'maximum', vendor: '10 (exclusive)', connector: '10' }]);
      expect(
        compareInputStrictness(
          { type: 'number', exclusiveMaximum: 10 },
          { type: 'number', exclusiveMaximum: 10 }
        )
      ).toEqual([]);
    });

    it("reads OpenAPI 3.0's boolean exclusiveMaximum as making maximum exclusive", () => {
      expect(
        compareInputStrictness(
          { type: 'number', maximum: 10, exclusiveMaximum: true },
          { type: 'number', maximum: 10 }
        )
      ).toEqual([{ keyword: 'maximum', vendor: '10 (exclusive)', connector: '10' }]);
    });

    it('takes the tighter of an inclusive and an exclusive bound', () => {
      expect(
        compareInputStrictness(
          { type: 'number', maximum: 10, exclusiveMaximum: 5 },
          { type: 'number', maximum: 7 }
        )
      ).toEqual([{ keyword: 'maximum', vendor: '5 (exclusive)', connector: '7' }]);
    });

    it('ignores a length or size floor of zero, which allows everything', () => {
      expect(compareInputStrictness({ type: 'string', minLength: 0 }, { type: 'string' })).toEqual(
        []
      );
      expect(compareInputStrictness({ type: 'array', minItems: 0 }, { type: 'array' })).toEqual([]);
    });

    it('keeps a minimum of zero, which rules out negatives', () => {
      expect(keywords({ type: 'integer', minimum: 0 }, { type: 'integer' })).toEqual(['minimum']);
    });

    it('checks string lengths and array sizes', () => {
      expect(
        keywords(
          { type: 'string', maxLength: 255, minLength: 2 },
          { type: 'string', maxLength: 1000 }
        )
      ).toEqual(['maxLength', 'minLength']);
      expect(keywords({ type: 'array', maxItems: 10 }, { type: 'array' })).toEqual(['maxItems']);
    });

    it('reads a pattern that refuses the empty string as a minLength of 1', () => {
      // Azure's `subscriptionId` has minLength 1; the AKS connector requires a GUID.
      const guid = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
      expect(keywords({ type: 'string', minLength: 1 }, { type: 'string', pattern: guid })).toEqual(
        []
      );
      expect(
        keywords({ type: 'string', minLength: 1 }, { type: 'string', pattern: '^[a-z]*$' })
      ).toEqual(['minLength']);
      expect(keywords({ type: 'string', minLength: 3 }, { type: 'string', pattern: guid })).toEqual(
        ['minLength']
      );
    });
  });

  describe('composition', () => {
    it('merges allOf parts before comparing', () => {
      expect(
        compareInputStrictness(
          { allOf: [{ type: 'string' }, { maxLength: 10 }] },
          { type: 'string', maxLength: 20 }
        )
      ).toEqual([{ keyword: 'maxLength', vendor: '10', connector: '20' }]);
    });

    it('takes the vendor branch the input matches best', () => {
      const vendor = { anyOf: [{ type: 'string', format: 'uuid' }, { type: 'integer' }] };
      expect(compareInputStrictness(vendor, { type: 'integer' })).toEqual([]);
    });

    it('compares a string input only with the vendor branches that take a string', () => {
      const vendor = { anyOf: [{ type: 'string', format: 'uuid' }, { type: 'integer' }] };
      expect(compareInputStrictness(vendor, { type: 'string' })).toEqual([
        { keyword: 'format', vendor: 'uuid', connector: 'nothing' },
      ]);
    });

    it('leaves out the null branch of a nullable vendor field', () => {
      expect(
        compareInputStrictness(
          { anyOf: [{ type: 'string', format: 'uuid' }, { type: 'null' }] },
          { type: 'string' }
        )
      ).toEqual([{ keyword: 'format', vendor: 'uuid', connector: 'nothing' }]);
    });

    it('leaves out the null branch of a nullable input', () => {
      expect(
        compareInputStrictness(
          { type: 'string', maxLength: 10 },
          { anyOf: [{ type: 'string', maxLength: 20 }, { type: 'null' }] }
        )
      ).toEqual([{ keyword: 'maxLength', vendor: '10', connector: '20' }]);
    });

    it('names every shape the vendor offers when the input restates none of them', () => {
      const vendor = {
        anyOf: [
          { type: 'string', format: 'uuid' },
          { type: 'string', pattern: '^[a-z0-9_-]+$' },
        ],
      };
      expect(compareInputStrictness(vendor, { type: 'string', maxLength: 100 })).toEqual([
        { keyword: 'anyOf', vendor: 'format uuid | pattern ^[a-z0-9_-]+$', connector: 'nothing' },
      ]);
    });

    it('accepts an input that restates one of the shapes the vendor offers', () => {
      const vendor = {
        anyOf: [
          { type: 'string', format: 'uuid' },
          { type: 'string', pattern: '^[a-z0-9_-]+$' },
        ],
      };
      expect(compareInputStrictness(vendor, { type: 'string', format: 'uuid' })).toEqual([]);
      expect(
        compareInputStrictness(vendor, {
          anyOf: [
            { type: 'string', format: 'uuid' },
            { type: 'string', pattern: '^[a-z0-9_-]+$' },
          ],
        })
      ).toEqual([]);
    });

    it('reports a gap only when every branch of the input has it', () => {
      const vendor = { type: 'string', maxLength: 10 };
      expect(
        compareInputStrictness(vendor, { anyOf: [{ maxLength: 5 }, { maxLength: 50 }] })
      ).toEqual([]);
      expect(
        compareInputStrictness(vendor, { anyOf: [{ maxLength: 20 }, { maxLength: 50 }] })
      ).toEqual([{ keyword: 'maxLength', vendor: '10', connector: '20' }]);
    });
  });

  describe('a fixed set of values', () => {
    it('is judged by what it allows, not by the keywords it repeats', () => {
      expect(
        compareInputStrictness({ type: 'string', maxLength: 100 }, { enum: ['ip-dst', 'domain'] })
      ).toEqual([]);
    });

    it('reports the values that break a vendor rule', () => {
      expect(
        compareInputStrictness({ type: 'string', maxLength: 5 }, { enum: ['short', 'much-longer'] })
      ).toEqual([{ keyword: 'maxLength', vendor: '5', connector: '["much-longer"]' }]);
    });

    it('checks the values against a vendor pattern', () => {
      expect(
        compareInputStrictness({ type: 'string', pattern: '^[a-z]+$' }, { enum: ['good', 'BAD1'] })
      ).toEqual([{ keyword: 'pattern', vendor: '^[a-z]+$', connector: '["BAD1"]' }]);
    });

    it('checks numbers against the vendor bounds', () => {
      expect(keywords({ type: 'integer', maximum: 10 }, { enum: [5, 50] })).toEqual(['maximum']);
    });
  });

  describe('kinds', () => {
    it('says nothing when the handler converts the value on its way out', () => {
      expect(
        compareInputStrictness(
          { type: 'integer', minimum: 0 },
          { type: 'string', description: 'an ISO 8601 timestamp the handler turns into millis' }
        )
      ).toEqual([]);
    });

    it('reads integer and number as the same kind', () => {
      expect(keywords({ type: 'integer', maximum: 10 }, { type: 'number' })).toEqual(['maximum']);
    });

    it('reads a nullable value as its named type', () => {
      expect(keywords({ type: 'string', maxLength: 5 }, { type: ['string', 'null'] })).toEqual([
        'maxLength',
      ]);
    });
  });

  it('says nothing about a schema it cannot read', () => {
    expect(compareInputStrictness(undefined, { type: 'string' })).toEqual([]);
    expect(compareInputStrictness({ type: 'string', format: 'uuid' }, true)).toEqual([]);
  });

  it('says nothing when the vendor constrains nothing', () => {
    expect(compareInputStrictness({ type: 'string' }, { type: 'string' })).toEqual([]);
  });
});

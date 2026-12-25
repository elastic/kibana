/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findUnknownVariables } from './find_unknown_variables';

const names = (template: string, columns: string[]) =>
  findUnknownVariables(template, columns).map(({ name }) => name);

describe('findUnknownVariables', () => {
  const columns = ['host.name', 'cpu', 'tags'];

  it('returns the variables that are not columns, as the executor sees them', () => {
    expect(names('{{ data.host.name }} {{ data.p95 }}', columns)).toEqual(['data.p95']);
  });

  it('returns every place a variable is used', () => {
    expect(names('{{ data.p95 }} {{ data.p95 | round: 2 }}', columns)).toEqual([
      'data.p95',
      'data.p95',
    ]);
  });

  it('accepts an object that groups columns and a property of a column value', () => {
    expect(names('{{ data.host }} {{ data.tags[0] }}', columns)).toEqual([]);
  });

  it('accepts a column read with brackets', () => {
    expect(names('{{ data["host.name"] }}', columns)).toEqual([]);
  });

  it('is case sensitive, like the engine', () => {
    expect(names('{{ data.CPU }}', columns)).toEqual(['data.CPU']);
  });

  it('finds variables used in conditions and filters, in order of appearance', () => {
    expect(names('{% if data.gone > 1 %}{{ data.other | round: 2 }}{% endif %}', columns)).toEqual([
      'data.gone',
      'data.other',
    ]);
  });

  it('ignores the rule fields and the locals of the template', () => {
    expect(
      names('{{ rule.name }} {% assign x = data.cpu %}{{ x }} {{ rule.tags[0] }}', columns)
    ).toEqual([]);
  });

  it('finds a variable outside the data and rule namespaces', () => {
    expect(findUnknownVariables('{{ flight.delay }} {{ delay }}', columns)).toEqual([
      expect.objectContaining({ name: 'flight.delay', kind: 'namespace' }),
      expect.objectContaining({ name: 'delay', kind: 'namespace' }),
    ]);
  });

  it('finds a rule field that does not exist', () => {
    expect(findUnknownVariables('{{ rule.name }} {{ rule.nmae }}', columns)).toEqual([
      expect.objectContaining({ name: 'rule.nmae', kind: 'ruleField' }),
    ]);
  });

  it('reports the variable a dynamic lookup depends on', () => {
    expect(names('{{ data[name] }}', columns)).toEqual(['name']);
  });

  it('does not check the data variables when the columns are not known', () => {
    expect(names('{{ data.p95 }} {{ delay }}', [])).toEqual(['delay']);
  });

  it('returns nothing for a template that does not parse', () => {
    expect(names('{{ data.p95', columns)).toEqual([]);
  });

  describe('ranges', () => {
    const rangeOf = (template: string) => findUnknownVariables(template, columns)[0].range;

    it('covers a variable read with dots', () => {
      expect(rangeOf('Delay: {{ data.p95 }}')).toEqual({
        startLineNumber: 1,
        startColumn: 11,
        endLineNumber: 1,
        endColumn: 19,
      });
    });

    it('covers a variable read with brackets, quotes included', () => {
      const template = '{{ data["a.b"] | upcase }}';
      expect(rangeOf(template)).toEqual({
        startLineNumber: 1,
        startColumn: 4,
        endLineNumber: 1,
        endColumn: 15,
      });
    });

    it('stops before the filters and the closing braces', () => {
      expect(rangeOf('{{ data.p95 | round: 2 }}')).toEqual({
        startLineNumber: 1,
        startColumn: 4,
        endLineNumber: 1,
        endColumn: 12,
      });
    });

    it('reads a bracket with a closing bracket inside its quotes whole', () => {
      expect(rangeOf('{{ data["a]b"] }}')).toEqual({
        startLineNumber: 1,
        startColumn: 4,
        endLineNumber: 1,
        endColumn: 15,
      });
    });

    it('locates a variable on a later line', () => {
      expect(rangeOf('first line\n[{{ flight.delay }}]')).toEqual({
        startLineNumber: 2,
        startColumn: 5,
        endLineNumber: 2,
        endColumn: 17,
      });
    });

    it('covers only the variable a dynamic lookup depends on', () => {
      expect(rangeOf('{{ data[name] }}')).toEqual({
        startLineNumber: 1,
        startColumn: 9,
        endLineNumber: 1,
        endColumn: 13,
      });
    });
  });
});

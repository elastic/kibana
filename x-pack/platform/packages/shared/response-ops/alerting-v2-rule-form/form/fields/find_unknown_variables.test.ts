/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findUnknownVariables } from './find_unknown_variables';

describe('findUnknownVariables', () => {
  const columns = ['host.name', 'cpu', 'tags'];

  it('returns the variables that are not columns, as written in the template', () => {
    expect(findUnknownVariables('{{ data.host.name }} {{ data.p95 }}', columns)).toEqual([
      'data.p95',
    ]);
  });

  it('lists a variable once, however many times it is used', () => {
    expect(findUnknownVariables('{{ data.p95 }} {{ data.p95 | round: 2 }}', columns)).toEqual([
      'data.p95',
    ]);
  });

  it('accepts an object that groups columns and a property of a column value', () => {
    expect(findUnknownVariables('{{ data.host }} {{ data.tags[0] }}', columns)).toEqual([]);
  });

  it('accepts a column read with brackets', () => {
    expect(findUnknownVariables('{{ data["host.name"] }}', columns)).toEqual([]);
  });

  it('is case sensitive, like the engine', () => {
    expect(findUnknownVariables('{{ data.CPU }}', columns)).toEqual(['data.CPU']);
  });

  it('finds variables used in conditions and filters', () => {
    expect(
      findUnknownVariables('{% if data.gone > 1 %}{{ data.other | round: 2 }}{% endif %}', columns)
    ).toEqual(['data.gone', 'data.other']);
  });

  it('ignores the rule fields and the locals of the template', () => {
    expect(
      findUnknownVariables(
        '{{ rule.name }} {% assign x = data.cpu %}{{ x }} {{ rule.tags[0] }}',
        columns
      )
    ).toEqual([]);
  });

  it('finds a variable outside the data and rule namespaces', () => {
    expect(findUnknownVariables('{{ flight.delay }} {{ delay }}', columns)).toEqual([
      'flight.delay',
      'delay',
    ]);
  });

  it('finds a rule field that does not exist', () => {
    expect(findUnknownVariables('{{ rule.name }} {{ rule.nmae }}', columns)).toEqual(['rule.nmae']);
  });

  it('reports the variable a dynamic lookup depends on', () => {
    expect(findUnknownVariables('{{ data[name] }}', columns)).toEqual(['name']);
  });

  it('does not check the data variables when the columns are not known', () => {
    expect(findUnknownVariables('{{ data.p95 }} {{ delay }}', [])).toEqual(['delay']);
  });

  it('returns nothing for a template that does not parse', () => {
    expect(findUnknownVariables('{{ data.p95', columns)).toEqual([]);
  });
});

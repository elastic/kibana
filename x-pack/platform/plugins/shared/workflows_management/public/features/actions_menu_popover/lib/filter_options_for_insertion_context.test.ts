/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  filterOptionsForInsertionContext,
  getSearchTreeForInsertionContext,
  omitDisabledTriggers,
} from './filter_options_for_insertion_context';
import type { ActionOptionData } from '../types';
import { isActionGroup } from '../types';

describe('filterOptionsForInsertionContext', () => {
  const options: ActionOptionData[] = [
    {
      id: 'triggers',
      label: 'Triggers',
      iconType: 'bolt',
      options: [{ id: 'manual', label: 'Manual', iconType: 'play' }],
    },
    {
      id: 'elasticsearch',
      label: 'Elasticsearch',
      iconType: 'logoElasticsearch',
      options: [{ id: 'elasticsearch.search', label: 'Search', iconType: 'search' }],
    },
    {
      id: 'flowControl',
      label: 'Flow control',
      iconType: 'branch',
      options: [{ id: 'if', label: 'If', iconType: 'branch' }],
    },
  ];

  it('returns all options when context is undefined', () => {
    expect(filterOptionsForInsertionContext(options, undefined)).toEqual(options);
  });

  it('returns only trigger leaves for trigger mode', () => {
    const result = filterOptionsForInsertionContext(options, { mode: 'trigger' });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('manual');
  });

  it('hides disabled trigger ids once omitDisabledTriggers is applied, in every mode', () => {
    const withoutManual = omitDisabledTriggers(options, ['manual']);
    expect(filterOptionsForInsertionContext(withoutManual, { mode: 'trigger' })).toEqual([]);

    const triggers = withoutManual.find((o) => o.id === 'triggers');
    expect(triggers && isActionGroup(triggers) ? triggers.options : undefined).toEqual([]);
    expect(withoutManual.map((o) => o.id)).toEqual(['triggers', 'elasticsearch', 'flowControl']);
  });

  it('returns the options unchanged when no trigger id is disabled', () => {
    expect(omitDisabledTriggers(options, undefined)).toBe(options);
    expect(omitDisabledTriggers(options, [])).toBe(options);
  });

  it('hides triggers for step mode but keeps flow control', () => {
    const result = filterOptionsForInsertionContext(options, { mode: 'step' });
    expect(result.map((o) => o.id)).toEqual(['elasticsearch', 'flowControl']);
  });

  it('hides triggers and flow control for error mode', () => {
    const result = filterOptionsForInsertionContext(options, { mode: 'error' });
    expect(result.map((o) => o.id)).toEqual(['elasticsearch']);
    expect(result.every((o) => isActionGroup(o) && o.options.length > 0)).toBe(true);
  });
});

describe('getSearchTreeForInsertionContext', () => {
  const manual: ActionOptionData = { id: 'manual', label: 'Manual', iconType: 'play' };
  const casesGroup: ActionOptionData = {
    id: 'triggers.cases',
    label: 'Cases',
    iconType: 'briefcase',
    options: [{ id: 'cases.caseCreated', label: 'Case created', iconType: 'briefcase' }],
  };
  const triggers: ActionOptionData = {
    id: 'triggers',
    label: 'Triggers',
    iconType: 'bolt',
    options: [manual, casesGroup],
  };
  const http: ActionOptionData = { id: 'http', label: 'HTTP', iconType: 'globe' };
  const options = [triggers, http];

  it('groups the leaf triggers under Triggers and keeps trigger groups top-level', () => {
    expect(getSearchTreeForInsertionContext(options, { mode: 'trigger' })).toEqual([
      { ...triggers, options: [manual] },
      casesGroup,
    ]);
  });

  it('has no Triggers entry in trigger mode when there are only trigger groups', () => {
    const onlyGroups = [{ ...triggers, options: [casesGroup] }, http];
    expect(getSearchTreeForInsertionContext(onlyGroups, { mode: 'trigger' })).toEqual([casesGroup]);
  });

  it('is empty in trigger mode when there is no Triggers group', () => {
    expect(getSearchTreeForInsertionContext([http], { mode: 'trigger' })).toEqual([]);
  });

  it('searches the same list it browses in the other modes', () => {
    expect(getSearchTreeForInsertionContext(options, undefined)).toEqual(options);
    expect(getSearchTreeForInsertionContext(options, { mode: 'step' })).toEqual([http]);
  });
});

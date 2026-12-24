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

  describe('the Section entry', () => {
    const withSection: ActionOptionData[] = options.map((option) =>
      option.id === 'flowControl' && isActionGroup(option)
        ? {
            ...option,
            options: [...option.options, { id: 'section', label: 'Section', iconType: 'apps' }],
          }
        : option
    );
    const flowControlIds = (result: ActionOptionData[]) =>
      result.flatMap((o) =>
        o.id === 'flowControl' && isActionGroup(o) ? o.options.map((x) => x.id) : []
      );

    it('is offered for a step that is not inside a section', () => {
      expect(
        flowControlIds(filterOptionsForInsertionContext(withSection, { mode: 'step' }))
      ).toEqual(['if', 'section']);
    });

    it('is hidden inside a section, because sections cannot be nested', () => {
      const result = filterOptionsForInsertionContext(withSection, {
        mode: 'step',
        insideSection: true,
      });

      expect(flowControlIds(result)).toEqual(['if']);
    });
  });

  it('hides triggers and flow control for error mode', () => {
    const result = filterOptionsForInsertionContext(options, { mode: 'error' });
    expect(result.map((o) => o.id)).toEqual(['elasticsearch']);
    expect(result.every((o) => isActionGroup(o) && o.options.length > 0)).toBe(true);
  });

  describe('Break and Continue, which only make sense in a loop body', () => {
    const withLoopActions: ActionOptionData[] = options.map((option) =>
      option.id === 'flowControl' && isActionGroup(option)
        ? {
            ...option,
            options: [
              ...option.options,
              { id: 'loop.break', label: 'Break', iconType: 'controls' },
              { id: 'loop.continue', label: 'Continue', iconType: 'controls' },
            ],
          }
        : option
    );
    const flowControlIds = (result: ActionOptionData[]) => {
      const group = result.find((o) => o.id === 'flowControl');
      return group && isActionGroup(group) ? group.options.map((o) => o.id) : undefined;
    };

    it('leaves them out without a context, as the YAML editor menu has none', () => {
      expect(flowControlIds(filterOptionsForInsertionContext(withLoopActions, undefined))).toEqual([
        'if',
      ]);
    });

    it.each([
      ['no loop is named', { mode: 'step' } as const],
      ['the insertion point is outside a loop', { mode: 'step', insideLoop: false } as const],
    ])('leaves them out when %s', (_label, context) => {
      expect(flowControlIds(filterOptionsForInsertionContext(withLoopActions, context))).toEqual([
        'if',
      ]);
    });

    it('offers them where the insertion point is inside a loop', () => {
      expect(
        flowControlIds(
          filterOptionsForInsertionContext(withLoopActions, { mode: 'step', insideLoop: true })
        )
      ).toEqual(['if', 'loop.break', 'loop.continue']);
    });

    it('does not touch the other options', () => {
      const result = filterOptionsForInsertionContext(withLoopActions, undefined);
      expect(result.map((o) => o.id)).toEqual(['triggers', 'elasticsearch', 'flowControl']);
    });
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

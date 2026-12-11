/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALL_OPTION_KEY, getOptionLabel, getSelectableOptions } from './get_selectable_options';

const toOptions = (names: string[]) => names.map((name) => ({ name, label: name.toUpperCase() }));

const getOptions = (params: Partial<Parameters<typeof getSelectableOptions>[0]> = {}) =>
  getSelectableOptions({
    options: toOptions(['aws', 'azure']),
    invalidOptions: [],
    selected: [],
    isLoading: false,
    hasError: false,
    ...params,
  });

const summary = (options: ReturnType<typeof getOptions>) =>
  options.map(({ key, label, checked }) => ({ key, label, checked }));

describe('getSelectableOptions', () => {
  it('lists the options with the selected ones checked', () => {
    expect(summary(getOptions({ selected: ['azure'] }))).toEqual([
      { key: 'aws', label: 'AWS', checked: undefined },
      { key: 'azure', label: 'AZURE', checked: 'on' },
    ]);
  });

  it('adds the all option first, checked when nothing is selected', () => {
    expect(summary(getOptions({ allLabel: 'All providers' }))[0]).toEqual({
      key: ALL_OPTION_KEY,
      label: 'All providers',
      checked: 'on',
    });
    expect(summary(getOptions({ allLabel: 'All providers', selected: ['aws'] }))[0].checked).toBe(
      undefined
    );
  });

  it('lists the invalid options that are selected before the others', () => {
    expect(
      summary(
        getOptions({ options: toOptions(['aws']), invalidOptions: ['gcp'], selected: ['gcp'] })
      )
    ).toEqual([
      { key: 'gcp', label: 'gcp', checked: 'on' },
      { key: 'aws', label: 'AWS', checked: undefined },
    ]);
  });

  it('lists a selected option that is not among the options, without a warning', () => {
    const options = getOptions({ options: toOptions(['aws']), selected: ['gcp'] });

    expect(summary(options)).toEqual([
      { key: 'gcp', label: 'gcp', checked: 'on' },
      { key: 'aws', label: 'AWS', checked: undefined },
    ]);
    expect(options[0].prepend).toBeUndefined();
  });

  it('does not list an invalid option that is no longer selected', () => {
    expect(
      summary(getOptions({ options: toOptions(['aws']), invalidOptions: ['gcp'], selected: [] }))
    ).toEqual([{ key: 'aws', label: 'AWS', checked: undefined }]);
  });

  it('lists the selected options when there is an error', () => {
    expect(summary(getOptions({ options: [], selected: ['aws'], hasError: true }))).toEqual([
      { key: 'aws', label: 'aws', checked: 'on' },
    ]);
  });

  it('lists the selected options while loading, before the values arrive', () => {
    expect(summary(getOptions({ options: [], selected: ['aws'], isLoading: true }))).toEqual([
      { key: 'aws', label: 'aws', checked: 'on' },
    ]);
  });

  it('does not repeat an option', () => {
    const keys = getOptions({
      options: toOptions(['aws', 'gcp']),
      invalidOptions: ['gcp'],
      selected: ['aws', 'gcp'],
      hasError: true,
    }).map(({ key }) => key);

    expect(keys).toEqual(['aws', 'gcp']);
  });
});

describe('getSelectableOptions with a limit of selected values', () => {
  const options = toOptions(['aws', 'azure', 'gcp']);
  const find = (result: ReturnType<typeof getOptions>, key: string) =>
    result.find((option) => option.key === key);

  it('leaves every option enabled below the limit', () => {
    const result = getOptions({ options, selected: ['aws'], maxSelected: 2 });

    result.forEach((option) => {
      expect(option.disabled).toBeUndefined();
      expect(option.toolTipContent).toBeUndefined();
    });
  });

  it('disables the options that are not selected once the limit is reached, and says why', () => {
    const result = getOptions({ options, selected: ['aws', 'azure'], maxSelected: 2 });

    expect(find(result, 'gcp')).toMatchObject({
      disabled: true,
      hasAriaDisabled: true,
      toolTipContent: 'You can select up to 2 values.',
    });
  });

  it('keeps the selected options enabled at the limit, so they can be unselected', () => {
    const result = getOptions({ options, selected: ['aws', 'azure'], maxSelected: 2 });

    expect(find(result, 'aws')?.disabled).toBeUndefined();
    expect(find(result, 'azure')?.disabled).toBeUndefined();
  });

  it('keeps a selected option that is not listed enabled at the limit', () => {
    const result = getOptions({
      options: toOptions(['aws']),
      selected: ['gcp', 'azure'],
      maxSelected: 2,
    });

    expect(find(result, 'gcp')?.disabled).toBeUndefined();
    expect(find(result, 'aws')?.disabled).toBe(true);
  });

  it('disables the other options when the selection is already above the limit', () => {
    const result = getOptions({ options, selected: ['aws', 'azure', 'x'], maxSelected: 2 });

    expect(find(result, 'gcp')?.disabled).toBe(true);
    expect(find(result, 'aws')?.disabled).toBeUndefined();
  });

  it('does not limit anything when there is no limit', () => {
    const result = getOptions({ options, selected: ['aws', 'azure', 'gcp'] });

    result.forEach((option) => expect(option.disabled).toBeUndefined());
  });
});

describe('getOptionLabel', () => {
  it('returns the label of the option', () => {
    expect(getOptionLabel(toOptions(['aws']), 'aws')).toBe('AWS');
  });

  it('falls back to the name when the option is not listed', () => {
    expect(getOptionLabel(toOptions(['aws']), 'gcp')).toBe('gcp');
  });
});

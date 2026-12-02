/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, screen } from '@testing-library/react';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import { Mappings } from './mappings';

jest.mock('./json_editor', () => ({
  EDITOR_MODE: { TEXT: 'text', JSON: 'json' },
  JsonEditor: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
    <textarea
      data-test-subj="mockJsonEditor"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

const mappings = { properties: { vector: { type: 'double' as const } } };
const validEdit = JSON.stringify({ properties: { vector: { type: 'dense_vector' } } });

describe('Mappings', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const edit = (value: string) => {
    fireEvent.change(screen.getByTestId('mockJsonEditor'), { target: { value } });
    act(() => {
      jest.advanceTimersByTime(500);
    });
  };

  it('passes edits through after the debounce', () => {
    const setMappings = jest.fn();
    renderWithI18n(<Mappings mappings={mappings} setMappings={setMappings} />);
    setMappings.mockClear();

    edit(validEdit);

    expect(setMappings).toHaveBeenLastCalledWith(validEdit);
  });

  it('passes invalid JSON through, so the import can be blocked, and then the fixed JSON', () => {
    const setMappings = jest.fn();
    renderWithI18n(<Mappings mappings={mappings} setMappings={setMappings} />);
    setMappings.mockClear();

    edit('{ "properties": ');
    expect(setMappings).toHaveBeenLastCalledWith('{ "properties": ');

    const original = JSON.stringify(mappings, null, 2);
    edit(original);
    expect(setMappings).toHaveBeenLastCalledWith(original);
  });
});

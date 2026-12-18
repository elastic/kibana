/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, screen } from '@testing-library/react';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import { IngestPipeline } from './pipeline';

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

const pipeline = { description: 'test', processors: [] };
const original = JSON.stringify(pipeline, null, 2);
const invalidEdit = '{ "processors": ';

describe('IngestPipeline', () => {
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

  it('passes invalid JSON through, then the fixed JSON', () => {
    const setPipeline = jest.fn();
    renderWithI18n(<IngestPipeline pipeline={pipeline} setPipeline={setPipeline} />);

    edit(invalidEdit);
    edit(original);

    expect(setPipeline).toHaveBeenCalledTimes(2);
    expect(setPipeline).toHaveBeenNthCalledWith(1, invalidEdit);
    expect(setPipeline).toHaveBeenNthCalledWith(2, original);
  });
});

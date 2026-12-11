/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { Process, ProcessEvent } from '@kbn/session-view-plugin/common';
import { DetailPanelProcessTab } from '@kbn/session-view-plugin/public';
import type { CustomProcess } from '../context';
import { ProcessTab } from './process_tab';

jest.mock('@kbn/session-view-plugin/public', () => ({
  DetailPanelProcessTab: jest.fn(() => <div data-test-subj="mockDetailPanelProcessTab" />),
}));

const lastProps = () => {
  const { calls } = jest.mocked(DetailPanelProcessTab).mock;
  return calls[calls.length - 1][0];
};

describe('<ProcessTab />', () => {
  beforeEach(() => jest.clearAllMocks());

  it('passes a Process through unchanged', () => {
    const process = { getAlerts: jest.fn(), getDetails: jest.fn() } as unknown as Process;

    render(<ProcessTab selectedProcess={process} index="index-1" />);

    expect(lastProps()).toEqual({ selectedProcess: process, index: 'index-1' });
  });

  it('rebuilds a partial Process from a CustomProcess', () => {
    const details = { process: { name: 'bash' } } as unknown as ProcessEvent;
    const customProcess: CustomProcess = { id: 'process-id', details, endTime: 'end-time' };

    render(<ProcessTab selectedProcess={customProcess} index="index-1" />);

    const { selectedProcess, index } = lastProps();
    expect(index).toBe('index-1');
    expect(selectedProcess?.id).toBe('process-id');
    expect(selectedProcess?.getDetails()).toBe(details);
    expect(selectedProcess?.getEndTime()).toBe('end-time');
  });

  it('passes null when no process is selected', () => {
    render(<ProcessTab selectedProcess={null} index="index-1" />);

    expect(lastProps()).toEqual({ selectedProcess: null, index: 'index-1' });
  });
});

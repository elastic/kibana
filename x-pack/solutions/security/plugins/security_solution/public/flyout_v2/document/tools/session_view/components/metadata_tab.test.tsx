/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { Process, ProcessEvent } from '@kbn/session-view-plugin/common';
import { DetailPanelMetadataTab } from '@kbn/session-view-plugin/public';
import type { CustomProcess } from '../context';
import { MetadataTab } from './metadata_tab';

jest.mock('@kbn/session-view-plugin/public', () => ({
  DetailPanelMetadataTab: jest.fn(() => <div data-test-subj="mockDetailPanelMetadataTab" />),
}));

const details = {
  host: { name: 'host-1' },
  container: { id: 'container-1' },
  orchestrator: { namespace: 'ns-1' },
  cloud: { provider: 'aws' },
} as unknown as ProcessEvent;

const lastProps = () => {
  const { calls } = jest.mocked(DetailPanelMetadataTab).mock;
  return calls[calls.length - 1][0];
};

describe('<MetadataTab />', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reads the metadata from getDetails() when the selected process is a Process', () => {
    const process = {
      getAlerts: jest.fn(),
      getDetails: () => details,
    } as unknown as Process;

    render(<MetadataTab selectedProcess={process} />);

    expect(lastProps()).toEqual({
      processHost: details.host,
      processContainer: details.container,
      processOrchestrator: details.orchestrator,
      processCloud: details.cloud,
    });
  });

  it('reads the metadata from details when the selected process is a CustomProcess', () => {
    const customProcess: CustomProcess = { id: 'process-id', details, endTime: 'end' };

    render(<MetadataTab selectedProcess={customProcess} />);

    expect(lastProps()).toEqual({
      processHost: details.host,
      processContainer: details.container,
      processOrchestrator: details.orchestrator,
      processCloud: details.cloud,
    });
  });

  it('passes no metadata when no process is selected', () => {
    render(<MetadataTab selectedProcess={null} />);

    expect(lastProps()).toEqual({
      processHost: undefined,
      processContainer: undefined,
      processOrchestrator: undefined,
      processCloud: undefined,
    });
  });
});

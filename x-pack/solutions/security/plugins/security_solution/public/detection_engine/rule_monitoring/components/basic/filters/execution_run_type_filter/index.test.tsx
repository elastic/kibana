/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { RuleRunTypeEnum } from '@kbn/security-solution-detection-common';
import { ExecutionRunTypeFilter } from '.';

import { useKibana } from '../../../../../../common/lib/kibana';
import { EventLogEventTypes } from '../../../../../../common/lib/telemetry';

jest.mock('../../../../../../common/lib/kibana');

const mockTelemetry = {
  reportEvent: jest.fn(),
};

const mockUseKibana = useKibana as jest.Mock;

mockUseKibana.mockReturnValue({
  services: {
    telemetry: mockTelemetry,
  },
});

const items = [RuleRunTypeEnum.backfill, RuleRunTypeEnum.standard];

describe('ExecutionRunTypeFilter', () => {
  it('calls telemetry.reportEvent on selection change', () => {
    const handleChange = jest.fn();

    render(<ExecutionRunTypeFilter items={items} selectedItems={[]} onChange={handleChange} />);

    const select = screen.getByText('Run type');
    fireEvent.click(select);

    const manualRun = screen.getByText('Manual');
    fireEvent.click(manualRun);

    expect(handleChange).toHaveBeenCalledWith([RuleRunTypeEnum.backfill]);
    expect(mockTelemetry.reportEvent).toHaveBeenCalledWith(
      EventLogEventTypes.EventLogFilterByRunType,
      {
        runType: [RuleRunTypeEnum.backfill],
      }
    );
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { TableTab, DETONATION_TABLE_TAB_TEST_ID } from './table_tab';
import { JsonTab, DETONATION_JSON_TAB_TEST_ID } from './json_tab';
import { DETONATION_DOCUMENT } from '../../report_document';
import { REPORT } from '../../report_data';

jest.mock('../../../shared/components/json_tab', () => ({
  JsonTab: ({
    value,
    showFooterOffset,
    'data-test-subj': dataTestSubj,
  }: {
    value: Record<string, unknown>;
    showFooterOffset: boolean;
    'data-test-subj'?: string;
  }) => (
    <pre data-test-subj={dataTestSubj} data-footer-offset={String(showFooterOffset)}>
      {JSON.stringify(value)}
    </pre>
  ),
}));

describe('detonation report document', () => {
  it('has the report fields the Table and JSON tabs show', () => {
    expect(DETONATION_DOCUMENT).toEqual(
      expect.objectContaining({
        event: expect.objectContaining({ kind: 'detonation' }),
        detonation: expect.objectContaining({
          report_id: REPORT.reportId,
          verdict: REPORT.verdict,
          score: REPORT.score,
        }),
        file: expect.objectContaining({
          name: REPORT.fileName,
          hash: expect.objectContaining({ sha256: REPORT.sha256 }),
        }),
        rule: { id: REPORT.ruleId, name: REPORT.ruleName },
      })
    );
  });
});

describe('<TableTab />', () => {
  it('lists the fields of the report with their values, and a filter', () => {
    const { getByTestId, getByText, container } = render(
      <IntlProvider locale="en">
        <QueryClientProvider client={new QueryClient()}>
          <TableTab />
        </QueryClientProvider>
      </IntlProvider>
    );

    expect(getByTestId(DETONATION_TABLE_TAB_TEST_ID)).toBeInTheDocument();
    expect(getByText('Field')).toBeInTheDocument();
    expect(getByText('Value')).toBeInTheDocument();
    expect(getByText('detonation.report_id')).toBeInTheDocument();
    expect(getByText(REPORT.reportId)).toBeInTheDocument();
    expect(container.querySelector('input[type="search"]')).toBeInTheDocument();
  });
});

describe('<JsonTab />', () => {
  it('shows the report as JSON', () => {
    const { getByTestId } = render(<JsonTab />);

    const json = getByTestId(DETONATION_JSON_TAB_TEST_ID);
    expect(JSON.parse(json.textContent ?? '')).toEqual(
      JSON.parse(JSON.stringify(DETONATION_DOCUMENT))
    );
    // The flyout has a footer, so the editor leaves room for it.
    expect(json).toHaveAttribute('data-footer-offset', 'false');
  });
});

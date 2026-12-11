/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { ValueFormatInfo } from './value_format_info';
import { VALUE_FORMAT_INFO_BUTTON_TEST_ID, VALUE_FORMAT_INFO_LINK_TEST_ID } from './test_ids';

const mockGetUrlForApp = jest.fn(
  (appId: string, { path }: { path: string }) => `/app/${appId}${path}`
);
let mockCapabilities: Record<string, unknown> = {};
jest.mock('../../../common/lib/kibana', () => ({
  useKibana: () => ({
    services: {
      application: { capabilities: mockCapabilities, getUrlForApp: mockGetUrlForApp },
    },
  }),
}));

const DATA_VIEW_ID = 'security-solution-default';

const renderAndOpen = (dataViewId?: string) => {
  render(
    <IntlProvider locale="en">
      <ValueFormatInfo dataViewId={dataViewId} />
    </IntlProvider>
  );
  fireEvent.click(screen.getByTestId(VALUE_FORMAT_INFO_BUTTON_TEST_ID));
};

describe('ValueFormatInfo', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCapabilities = { management: { kibana: { indexPatterns: true } } };
  });

  it('should explain where value formats come from', () => {
    renderAndOpen(DATA_VIEW_ID);

    expect(screen.getByText('Value formatting')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Field formatters on the Security solution default data view control how values appear here.'
      )
    ).toBeInTheDocument();
  });

  it('should link to the data view page in a new tab', () => {
    renderAndOpen(DATA_VIEW_ID);

    const link = screen.getByTestId(VALUE_FORMAT_INFO_LINK_TEST_ID);
    expect(link).toHaveAttribute(
      'href',
      `/app/management/kibana/dataViews/dataView/${DATA_VIEW_ID}`
    );
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('should hide the link when the user cannot manage data views', () => {
    mockCapabilities = { management: { kibana: { indexPatterns: false } } };
    renderAndOpen(DATA_VIEW_ID);

    expect(screen.queryByTestId(VALUE_FORMAT_INFO_LINK_TEST_ID)).not.toBeInTheDocument();
  });

  it('should hide the link when the data view id is unknown', () => {
    renderAndOpen();

    expect(screen.queryByTestId(VALUE_FORMAT_INFO_LINK_TEST_ID)).not.toBeInTheDocument();
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react';

import { ExceptionListTypeEnum } from '@kbn/securitysolution-io-ts-list-types';
import { fetchExceptionListsItemsByListIds } from '@kbn/securitysolution-list-api';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import { ExceptionsViewer } from '.';
import { useKibana } from '../../../../common/lib/kibana';
import { createSecuritySolutionStorageMock, TestProviders } from '../../../../common/mock';
import type { Rule } from '../../../rule_management/logic/types';
import { mockRule } from '../../../rule_management_ui/components/rules_table/__mocks__/mock';
import { useFindExceptionListReferences } from '../../logic/use_find_references';
import { useEndpointExceptionsCapability } from '../../../../exceptions/hooks/use_endpoint_exceptions_capability';
import { useIsExperimentalFeatureEnabled } from '../../../../common/hooks/use_experimental_features';
import { useGetEndpointExceptionsPerPolicyOptIn } from '../../../../management/hooks/artifacts/use_endpoint_per_policy_opt_in';

jest.mock('../../../../exceptions/hooks/use_endpoint_exceptions_capability');
jest.mock('../../../../common/lib/kibana');
jest.mock('@kbn/securitysolution-list-api');
jest.mock('../../logic/use_find_references');
jest.mock('../../../../common/hooks/use_experimental_features');
jest.mock('../../../../management/hooks/artifacts/use_endpoint_per_policy_opt_in');

const mockFetchItems = fetchExceptionListsItemsByListIds as jest.Mock;

const item = getExceptionListItemSchemaMock({
  list_id: 'list_id',
  name: 'Sample Exception List Item',
  entries: [
    {
      field: 'unique_value.test',
      operator: 'included',
      type: 'match_any',
      value: ['foo'],
    },
  ],
});

const withItem = { page: 1, per_page: 25, total: 1, data: [item] };
const withoutItems = { page: 1, per_page: 25, total: 0, data: [] };

const rule: Rule = {
  ...mockRule('123'),
  exceptions_list: [
    { id: '5b543420', list_id: 'list_id', type: 'detection', namespace_type: 'single' },
  ],
};

const typeInSearchBox = (getByTestId: (id: string) => HTMLElement, text: string) =>
  fireEvent.change(getByTestId('exceptionsViewerSearchBar'), { target: { value: text } });

describe('ExceptionsViewer search', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    (useKibana as jest.Mock).mockReturnValue({
      services: {
        http: {},
        application: { getUrlForApp: () => 'some/url' },
        storage: createSecuritySolutionStorageMock().storage,
      },
    });
    (useEndpointExceptionsCapability as jest.Mock).mockReturnValue(true);
    (useIsExperimentalFeatureEnabled as jest.Mock).mockReturnValue(false);
    (useGetEndpointExceptionsPerPolicyOptIn as jest.Mock).mockReturnValue({
      data: { status: false },
    });
    (useFindExceptionListReferences as jest.Mock).mockReturnValue([
      false,
      false,
      {
        list_id: {
          id: '5b543420',
          list_id: 'list_id',
          name: 'Exceptions for rule',
          type: 'detection',
          namespace_type: 'single',
          referenced_rules: [],
        },
      },
      jest.fn(),
    ]);
  });

  const renderViewer = () =>
    render(
      <TestProviders>
        <ExceptionsViewer
          rule={rule}
          listTypes={[ExceptionListTypeEnum.DETECTION]}
          isViewReadOnly={false}
        />
      </TestProviders>
    );

  it('shows the items that match the search', async () => {
    mockFetchItems.mockImplementation(async ({ search }) =>
      search === 'abc' ? withoutItems : withItem
    );
    const { getByTestId, queryByTestId } = renderViewer();
    await waitFor(() => expect(getByTestId('exceptionItemContainer')).toBeInTheDocument());

    typeInSearchBox(getByTestId, 'foo');
    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenCalledWith(expect.objectContaining({ search: 'foo' }))
    );
    expect(getByTestId('exceptionItemContainer')).toBeInTheDocument();

    typeInSearchBox(getByTestId, 'abc');
    await waitFor(() =>
      expect(getByTestId('exceptionItemViewerEmptyPrompts-emptySearch')).toBeInTheDocument()
    );
    expect(queryByTestId('exceptionItemContainer')).not.toBeInTheDocument();
  });

  it('ignores a slow response for an earlier search term that arrives after the latest one', async () => {
    let resolveSlowResponse: () => void = () => {};
    mockFetchItems.mockImplementation(({ search }) => {
      if (search === 'f') {
        // The response for the first typed character arrives last
        return new Promise((resolve) => {
          resolveSlowResponse = () => resolve(withoutItems);
        });
      }
      return Promise.resolve(withItem);
    });
    const { getByTestId, queryByTestId } = renderViewer();
    await waitFor(() => expect(getByTestId('exceptionItemContainer')).toBeInTheDocument());

    typeInSearchBox(getByTestId, 'f');
    typeInSearchBox(getByTestId, 'foo');
    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenCalledWith(expect.objectContaining({ search: 'foo' }))
    );
    expect(mockFetchItems).toHaveBeenCalledWith(expect.objectContaining({ search: 'f' }));

    await act(async () => {
      resolveSlowResponse();
    });

    expect(getByTestId('exceptionItemContainer')).toBeInTheDocument();
    expect(queryByTestId('exceptionItemViewerEmptyPrompts-emptySearch')).not.toBeInTheDocument();
  });
});

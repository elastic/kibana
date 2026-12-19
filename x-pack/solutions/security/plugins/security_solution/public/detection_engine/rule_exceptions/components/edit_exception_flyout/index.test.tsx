/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { TestProviders } from '../../../../common/mock';

import { EditExceptionFlyout } from '.';
import { useCurrentUser } from '../../../../common/lib/kibana';
import { useFetchIndex } from '../../../../common/containers/source';
import { createStubIndexPattern } from '@kbn/data-plugin/common/stubs';
import { useSignalIndex } from '../../../../detections/containers/detection_engine/alerts/use_signal_index';
import { useAlertsPrivileges } from '../../../../detections/containers/detection_engine/alerts/use_alerts_privileges';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';
import type { Rule } from '../../../rule_management/logic/types';
import type { EntriesArray } from '@kbn/securitysolution-io-ts-list-types';
import { ExceptionListTypeEnum } from '@kbn/securitysolution-io-ts-list-types';
import {
  getRulesEqlSchemaMock,
  getRulesSchemaMock,
} from '../../../../../common/api/detection_engine/model/rule_schema/mocks';

import { getExceptionBuilderComponentLazy } from '@kbn/lists-plugin/public';
import { getExceptionListSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_schema.mock';
import { useFetchIndexPatterns } from '../../logic/use_exception_flyout_data';
import { useCreateOrUpdateException } from '../../logic/use_create_update_exception';
import { useFindExceptionListReferences } from '../../logic/use_find_references';
import { MAX_COMMENT_LENGTH } from '../../../../../common/constants';

jest.mock('../../../../common/lib/kibana');
jest.mock('../../logic/use_create_update_exception');
jest.mock('../../logic/use_exception_flyout_data');
jest.mock('../../../../common/containers/source');
jest.mock('../../logic/use_find_references');
jest.mock('../../logic/use_fetch_or_create_rule_exception_list');
jest.mock('../../../../detections/containers/detection_engine/alerts/use_signal_index');
jest.mock('../../../../detections/containers/detection_engine/alerts/use_alerts_privileges');
jest.mock('../../../rule_management/logic/use_rule');
jest.mock('@kbn/lists-plugin/public');

const mockGetExceptionBuilderComponentLazy = getExceptionBuilderComponentLazy as jest.Mock<
  ReturnType<typeof getExceptionBuilderComponentLazy>
>;
const mockUseSignalIndex = useSignalIndex as jest.Mock<Partial<ReturnType<typeof useSignalIndex>>>;
const mockUseFetchIndex = useFetchIndex as jest.Mock;
const mockUseCurrentUser = useCurrentUser as jest.Mock<Partial<ReturnType<typeof useCurrentUser>>>;
const mockFetchIndexPatterns = useFetchIndexPatterns as jest.Mock<
  ReturnType<typeof useFetchIndexPatterns>
>;
const mockUseAddOrUpdateException = useCreateOrUpdateException as jest.Mock<
  ReturnType<typeof useCreateOrUpdateException>
>;
const mockUseFindExceptionListReferences = useFindExceptionListReferences as jest.Mock;
const mockUseAlertsPrivileges = useAlertsPrivileges as jest.Mock;

describe('When the edit exception modal is opened', () => {
  beforeEach(() => {
    const emptyComp = <span data-test-subj="edit-exception-builder" />;
    mockGetExceptionBuilderComponentLazy.mockReturnValue(emptyComp);
    mockUseSignalIndex.mockReturnValue({
      loading: false,
      signalIndexName: 'test-signal',
    });
    mockUseAddOrUpdateException.mockImplementation(() => [false, jest.fn()]);
    mockUseAlertsPrivileges.mockReturnValue({
      hasAlertsUpdate: true,
      hasAlertsRead: true,
    });
    const flyoutDataViewStub = createStubIndexPattern({
      spec: {
        id: '1234',
        title: 'filebeat-*',
        fields: {
          'event.code': {
            name: 'event.code',
            type: 'string',
            aggregatable: true,
            searchable: true,
          },
          'file.path.caseless': {
            name: 'file.path.caseless',
            type: 'string',
            aggregatable: true,
            searchable: true,
          },
          subject_name: {
            name: 'subject_name',
            type: 'string',
            aggregatable: true,
            searchable: true,
          },
          trusted: {
            name: 'trusted',
            type: 'string',
            aggregatable: true,
            searchable: true,
          },
          'file.hash.sha256': {
            name: 'file.hash.sha256',
            type: 'string',
            aggregatable: true,
            searchable: true,
          },
        },
      },
    });
    mockUseFetchIndex.mockImplementation(() => [false, { indexPatterns: flyoutDataViewStub }]);
    mockUseCurrentUser.mockReturnValue({ username: 'test-username' });
    // After elastic/kibana#253666 the bulk-close gate sources its fields from
    // `useFetchIndexPatterns` (the data view backing the field picker) rather
    // than the alerts wildcard. Use the same field set here so the gate sees
    // entries the test exercises (e.g. `file.hash.sha256`).
    mockFetchIndexPatterns.mockImplementation(() => ({
      isLoading: false,
      indexPatterns: flyoutDataViewStub,
      getExtendedFields: () => Promise.resolve([]),
    }));
    mockUseFindExceptionListReferences.mockImplementation(() => [
      false,
      false,
      {
        my_list_id: {
          ...getExceptionListSchemaMock(),
          id: '123',
          list_id: 'my_list_id',
          namespace_type: 'single',
          type: ExceptionListTypeEnum.DETECTION,
          name: 'My exception list',
          referenced_rules: [
            {
              id: '345',
              name: 'My rule',
              rule_id: 'my_rule_id',
              exception_lists: [
                {
                  id: '1234',
                  list_id: 'my_list_id',
                  namespace_type: 'single',
                  type: ExceptionListTypeEnum.DETECTION,
                },
              ],
            },
          ],
        },
      },
      jest.fn(),
    ]);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('when the modal is loading', () => {
    it('renders the loading spinner', async () => {
      mockFetchIndexPatterns.mockImplementation(() => ({
        isLoading: true,
        indexPatterns: { fields: [], title: 'foo' },
        getExtendedFields: () => Promise.resolve([]),
      }));

      render(
        <TestProviders>
          <EditExceptionFlyout
            list={getExceptionListSchemaMock()}
            itemToEdit={getExceptionListItemSchemaMock()}
            showAlertCloseOptions
            onCancel={jest.fn()}
            onConfirm={jest.fn()}
          />
        </TestProviders>
      );

      await waitFor(() => {
        expect(screen.getByTestId('loadingEditExceptionFlyout')).toBeInTheDocument();
      });
    });
  });

  describe('exception list type of "endpoint"', () => {
    beforeEach(() => {
      mockUseFindExceptionListReferences.mockImplementation(() => [
        false,
        false,
        {
          endpoint_list: {
            ...getExceptionListSchemaMock(),
            id: '123',
            list_id: 'endpoint_list',
            namespace_type: 'agnostic',
            type: ExceptionListTypeEnum.ENDPOINT,
            name: 'My exception list',
            referenced_rules: [
              {
                id: '345',
                name: 'My rule',
                rule_id: 'my_rule_id',
                exception_lists: [
                  {
                    id: 'endpoint_list',
                    list_id: 'endpoint_list',
                    namespace_type: 'single',
                    type: ExceptionListTypeEnum.ENDPOINT,
                  },
                ],
              },
            ],
          },
        },
        jest.fn(),
      ]);
    });

    describe('common functionality to test', () => {
      beforeEach(async () => {
        render(
          <TestProviders>
            <EditExceptionFlyout
              list={{
                ...getExceptionListSchemaMock(),
                type: 'endpoint',
                namespace_type: 'agnostic',
                list_id: 'endpoint_list',
                id: 'endpoint_list',
              }}
              rule={
                {
                  ...getRulesSchemaMock(),
                  exceptions_list: [
                    {
                      id: 'endpoint_list',
                      list_id: 'endpoint_list',
                      type: 'endpoint',
                      namespace_type: 'agnostic',
                    },
                  ],
                } as Rule
              }
              itemToEdit={getExceptionListItemSchemaMock()}
              showAlertCloseOptions
              onCancel={jest.fn()}
              onConfirm={jest.fn()}
            />
          </TestProviders>
        );
        const callProps = mockGetExceptionBuilderComponentLazy.mock.calls[0][0];
        await waitFor(() =>
          callProps.onChange({ exceptionItems: [...callProps.exceptionListItems] })
        );
      });

      it('should render item name input', () => {
        expect(screen.getByTestId('exceptionFlyoutNameInput')).toBeInTheDocument();
      });

      it('should render OS info', () => {
        expect(screen.getByTestId('exceptionItemSelectedOs')).toBeInTheDocument();
      });

      it('should render the exception builder', () => {
        expect(screen.getByTestId('edit-exception-builder')).toBeInTheDocument();
      });

      it('does NOT render section showing list or rule item assigned to', () => {
        expect(screen.queryByTestId('exceptionItemLinkedToListSection')).not.toBeInTheDocument();
        expect(screen.queryByTestId('exceptionItemLinkedToRuleSection')).not.toBeInTheDocument();
      });

      it('should contain the endpoint specific documentation text', () => {
        expect(screen.getByTestId('addExceptionEndpointText')).toBeInTheDocument();
      });

      it('should NOT display the eql sequence callout', () => {
        expect(screen.queryByTestId('eqlSequenceCallout')).not.toBeInTheDocument();
      });

      it('should show a warning callout if wildcard is used', async () => {
        const callProps = mockGetExceptionBuilderComponentLazy.mock.calls[0][0];
        await waitFor(() =>
          callProps.onChange({
            exceptionItems: [
              {
                ...getExceptionListItemSchemaMock(),
                entries: [
                  {
                    field: 'event.category',
                    operator: 'included',
                    type: 'match',
                    value: 'wildcardvalue?',
                  },
                ],
              },
            ],
          })
        );

        expect(screen.getByTestId('wildcardWithWrongOperatorCallout')).toBeInTheDocument();
      });

      it('should show a warning callout if there is a partial code signature entry with only subject_name', async () => {
        const callProps = mockGetExceptionBuilderComponentLazy.mock.calls[0][0];
        await waitFor(() =>
          callProps.onChange({
            exceptionItems: [
              {
                ...getExceptionListItemSchemaMock(),
                entries: [
                  {
                    field: 'process.code_signature.subject_name',
                    operator: 'included',
                    type: 'match',
                    value: 'asdf',
                  },
                ],
              },
            ],
          })
        );

        expect(screen.getByTestId('partialCodeSignatureCallout')).toBeInTheDocument();
      });

      it('should show a warning callout if there is a partial code signature entry with only trusted field', async () => {
        const callProps = mockGetExceptionBuilderComponentLazy.mock.calls[0][0];
        await waitFor(() =>
          callProps.onChange({
            exceptionItems: [
              {
                ...getExceptionListItemSchemaMock(),
                entries: [
                  {
                    field: 'process.code_signature.trusted',
                    operator: 'included',
                    type: 'match',
                    value: 'true',
                  },
                ],
              },
            ],
          })
        );

        expect(screen.getByTestId('partialCodeSignatureCallout')).toBeInTheDocument();
      });
    });

    describe('when exception entry fields and index allow user to bulk close', () => {
      beforeEach(async () => {
        const exceptionItemMock = {
          ...getExceptionListItemSchemaMock(),
          entries: [
            { field: 'file.hash.sha256', operator: 'included', type: 'match' },
          ] as EntriesArray,
        };

        render(
          <TestProviders>
            <EditExceptionFlyout
              rule={
                {
                  ...getRulesSchemaMock(),
                  exceptions_list: [
                    {
                      id: 'endpoint_list',
                      list_id: 'endpoint_list',
                      type: 'endpoint',
                      namespace_type: 'agnostic',
                    },
                  ],
                } as Rule
              }
              list={{
                ...getExceptionListSchemaMock(),
                type: 'endpoint',
                namespace_type: 'agnostic',
                list_id: 'endpoint_list',
                id: 'endpoint_list',
              }}
              itemToEdit={exceptionItemMock}
              showAlertCloseOptions
              onCancel={jest.fn()}
              onConfirm={jest.fn()}
            />
          </TestProviders>
        );
        const callProps = mockGetExceptionBuilderComponentLazy.mock.calls[0][0];
        await waitFor(() =>
          callProps.onChange({ exceptionItems: [...callProps.exceptionListItems] })
        );
      });

      it('should have the bulk close checkbox enabled', () => {
        const checkbox = screen.getByTestId('bulkCloseAlertOnAddExceptionCheckbox');
        expect(checkbox).not.toBeDisabled();
      });
    });

    describe('when entry has non ecs type', () => {
      beforeEach(async () => {
        render(
          <TestProviders>
            <EditExceptionFlyout
              list={{
                ...getExceptionListSchemaMock(),
                type: 'endpoint',
                namespace_type: 'agnostic',
                list_id: 'endpoint_list',
                id: 'endpoint_list',
              }}
              rule={
                {
                  ...getRulesSchemaMock(),
                  exceptions_list: [
                    {
                      id: 'endpoint_list',
                      list_id: 'endpoint_list',
                      type: 'endpoint',
                      namespace_type: 'agnostic',
                    },
                  ],
                } as Rule
              }
              itemToEdit={getExceptionListItemSchemaMock()}
              showAlertCloseOptions
              onCancel={jest.fn()}
              onConfirm={jest.fn()}
            />
          </TestProviders>
        );
        const callProps = mockGetExceptionBuilderComponentLazy.mock.calls[0][0];
        await waitFor(() =>
          callProps.onChange({ exceptionItems: [...callProps.exceptionListItems] })
        );
      });

      it('should have the bulk close checkbox enabled (warning shown on check)', () => {
        const checkbox = screen.getByTestId('bulkCloseAlertOnAddExceptionCheckbox');
        expect(checkbox).not.toBeDisabled();
      });
    });
  });

  describe('exception list type of "detection"', () => {
    beforeEach(async () => {
      render(
        <TestProviders>
          <EditExceptionFlyout
            list={{
              ...getExceptionListSchemaMock(),
              type: 'detection',
              namespace_type: 'single',
              list_id: 'my_list_id',
              id: '1234',
            }}
            rule={
              {
                ...getRulesSchemaMock(),
                id: '345',
                name: 'My rule',
                rule_id: 'my_rule_id',
                exceptions_list: [
                  {
                    id: '1234',
                    list_id: 'my_list_id',
                    type: 'detection',
                    namespace_type: 'single',
                  },
                ],
              } as Rule
            }
            itemToEdit={getExceptionListItemSchemaMock()}
            showAlertCloseOptions
            onCancel={jest.fn()}
            onConfirm={jest.fn()}
          />
        </TestProviders>
      );
      const callProps = mockGetExceptionBuilderComponentLazy.mock.calls[0][0];
      await waitFor(() =>
        callProps.onChange({ exceptionItems: [...callProps.exceptionListItems] })
      );
    });

    it('should render item name input', () => {
      expect(screen.getByTestId('exceptionFlyoutNameInput')).toBeInTheDocument();
    });

    it('should not render OS info', () => {
      expect(screen.queryByTestId('exceptionItemSelectedOs')).not.toBeInTheDocument();
    });

    it('should render the exception builder', () => {
      expect(screen.getByTestId('edit-exception-builder')).toBeInTheDocument();
    });

    it('does render section showing list item is assigned to', () => {
      expect(screen.getByTestId('exceptionItemLinkedToListSection')).toBeInTheDocument();
    });

    it('does NOT render section showing rule item is assigned to', () => {
      expect(screen.queryByTestId('exceptionItemLinkedToRuleSection')).not.toBeInTheDocument();
    });

    it('should NOT contain the endpoint specific documentation text', () => {
      expect(screen.queryByTestId('addExceptionEndpointText')).not.toBeInTheDocument();
    });

    it('should NOT display the eql sequence callout', () => {
      expect(screen.queryByTestId('eqlSequenceCallout')).not.toBeInTheDocument();
    });
  });

  describe('exception list type of "rule_default"', () => {
    beforeEach(async () => {
      mockUseFindExceptionListReferences.mockImplementation(() => [
        false,
        false,
        {
          my_list_id: {
            ...getExceptionListSchemaMock(),
            id: '123',
            list_id: 'my_list_id',
            namespace_type: 'single',
            type: ExceptionListTypeEnum.RULE_DEFAULT,
            name: 'My exception list',
            referenced_rules: [
              {
                id: '345',
                name: 'My rule',
                rule_id: 'my_rule_id',
                exception_lists: [
                  {
                    id: '1234',
                    list_id: 'my_list_id',
                    namespace_type: 'single',
                    type: ExceptionListTypeEnum.RULE_DEFAULT,
                  },
                ],
              },
            ],
          },
        },
        jest.fn(),
      ]);

      render(
        <TestProviders>
          <EditExceptionFlyout
            list={{
              ...getExceptionListSchemaMock(),
              type: 'rule_default',
              namespace_type: 'single',
              list_id: 'my_list_id',
              id: '1234',
            }}
            rule={
              {
                ...getRulesSchemaMock(),
                id: '345',
                name: 'My rule',
                rule_id: 'my_rule_id',
                exceptions_list: [
                  {
                    id: '1234',
                    list_id: 'my_list_id',
                    type: 'rule_default',
                    namespace_type: 'single',
                  },
                ],
              } as Rule
            }
            itemToEdit={getExceptionListItemSchemaMock()}
            showAlertCloseOptions
            onCancel={jest.fn()}
            onConfirm={jest.fn()}
          />
        </TestProviders>
      );
      const callProps = mockGetExceptionBuilderComponentLazy.mock.calls[0][0];
      await waitFor(() =>
        callProps.onChange({ exceptionItems: [...callProps.exceptionListItems] })
      );
    });

    it('should render item name input', () => {
      expect(screen.getByTestId('exceptionFlyoutNameInput')).toBeInTheDocument();
    });

    it('should not render OS info', () => {
      expect(screen.queryByTestId('exceptionItemSelectedOs')).not.toBeInTheDocument();
    });

    it('should render the exception builder', () => {
      expect(screen.getByTestId('edit-exception-builder')).toBeInTheDocument();
    });

    it('does NOT render section showing list item is assigned to', () => {
      expect(screen.queryByTestId('exceptionItemLinkedToListSection')).not.toBeInTheDocument();
    });

    it('does render section showing rule item is assigned to', () => {
      expect(screen.getByTestId('exceptionItemLinkedToRuleSection')).toBeInTheDocument();
    });

    it('should NOT contain the endpoint specific documentation text', () => {
      expect(screen.queryByTestId('addExceptionEndpointText')).not.toBeInTheDocument();
    });

    it('should NOT display the eql sequence callout', () => {
      expect(screen.queryByTestId('eqlSequenceCallout')).not.toBeInTheDocument();
    });
  });

  describe('when an exception assigned to a sequence eql rule type is passed', () => {
    beforeEach(async () => {
      render(
        <TestProviders>
          <EditExceptionFlyout
            list={{
              ...getExceptionListSchemaMock(),
              type: 'detection',
              namespace_type: 'single',
              list_id: 'my_list_id',
              id: '1234',
            }}
            rule={
              {
                ...getRulesEqlSchemaMock(),
                id: '345',
                name: 'My rule',
                rule_id: 'my_rule_id',
                query:
                  'sequence [process where process.name = "test.exe"] [process where process.name = "explorer.exe"]',
                exceptions_list: [
                  {
                    id: '1234',
                    list_id: 'my_list_id',
                    type: 'detection',
                    namespace_type: 'single',
                  },
                ],
              } as Rule
            }
            itemToEdit={getExceptionListItemSchemaMock()}
            showAlertCloseOptions
            onCancel={jest.fn()}
            onConfirm={jest.fn()}
          />
        </TestProviders>
      );
      const callProps = mockGetExceptionBuilderComponentLazy.mock.calls[0][0];
      await waitFor(() =>
        callProps.onChange({ exceptionItems: [...callProps.exceptionListItems] })
      );
    });

    // The non-ECS field check no longer disables bulk close after
    // elastic/kibana#253666 — the warning callout fills that role.
    it('should have the bulk close checkbox enabled (warning shown on check)', () => {
      const checkbox = screen.getByTestId('bulkCloseAlertOnAddExceptionCheckbox');
      expect(checkbox).not.toBeDisabled();
    });

    it('should display the eql sequence callout', () => {
      expect(screen.getByTestId('eqlSequenceCallout')).toBeInTheDocument();
    });
  });

  describe('error states', () => {
    it('when there are exception builder errors has submit button disabled', async () => {
      render(
        <TestProviders>
          <EditExceptionFlyout
            list={{
              ...getExceptionListSchemaMock(),
              type: 'detection',
              namespace_type: 'single',
              list_id: 'my_list_id',
              id: '1234',
            }}
            rule={
              {
                ...getRulesSchemaMock(),
                id: '345',
                name: 'My rule',
                rule_id: 'my_rule_id',
                exceptions_list: [
                  {
                    id: '1234',
                    list_id: 'my_list_id',
                    type: 'detection',
                    namespace_type: 'single',
                  },
                ],
              } as Rule
            }
            itemToEdit={getExceptionListItemSchemaMock()}
            showAlertCloseOptions
            onCancel={jest.fn()}
            onConfirm={jest.fn()}
          />
        </TestProviders>
      );
      const callProps = mockGetExceptionBuilderComponentLazy.mock.calls[0][0];
      await waitFor(() => callProps.onChange({ exceptionItems: [], errorExists: true }));

      expect(screen.getByTestId('editExceptionConfirmButton')).toBeDisabled();
    });

    it('when there is a comment error has submit button disabled', async () => {
      render(
        <TestProviders>
          <EditExceptionFlyout
            list={{
              ...getExceptionListSchemaMock(),
              type: 'detection',
              namespace_type: 'single',
              list_id: 'my_list_id',
              id: '1234',
            }}
            rule={
              {
                ...getRulesEqlSchemaMock(),
                id: '345',
                name: 'My rule',
                rule_id: 'my_rule_id',
                query:
                  'sequence [process where process.name = "test.exe"] [process where process.name = "explorer.exe"]',
                exceptions_list: [
                  {
                    id: '1234',
                    list_id: 'my_list_id',
                    type: 'detection',
                    namespace_type: 'single',
                  },
                ],
              } as Rule
            }
            itemToEdit={getExceptionListItemSchemaMock()}
            showAlertCloseOptions
            onCancel={jest.fn()}
            onConfirm={jest.fn()}
          />
        </TestProviders>
      );

      const commentInput = screen.getByLabelText('Comment Input');

      const commentErrorMessage = `The length of the comment is too long. The maximum length is ${MAX_COMMENT_LENGTH} characters.`;
      expect(screen.queryByText(commentErrorMessage)).not.toBeInTheDocument();

      // Put comment with the length above maximum allowed
      act(() => {
        fireEvent.change(commentInput, {
          target: {
            value: [...new Array(MAX_COMMENT_LENGTH + 1).keys()].map((_) => 'a').join(''),
          },
        });
        fireEvent.blur(commentInput);
      });

      expect(screen.getByText(commentErrorMessage)).toBeInTheDocument();
      expect(screen.getByTestId('editExceptionConfirmButton')).toBeDisabled();
    });
  });

  describe('bulk close and runtime-field resolution', () => {
    // Stable instance — the alerts-actions component memoizes on the
    // `indexPatterns` identity, so the mock must not mint a new stub per call.
    const alertsIndexStub = createStubIndexPattern({
      spec: { id: 'alerts-stub', title: '.alerts-security.alerts-default' },
    });

    const renderFlyoutAndSetItems = async () => {
      render(
        <TestProviders>
          <EditExceptionFlyout
            list={{
              ...getExceptionListSchemaMock(),
              type: 'detection',
              namespace_type: 'single',
              list_id: 'my_list_id',
              id: '1234',
            }}
            rule={
              {
                ...getRulesSchemaMock(),
                id: '345',
                name: 'My rule',
                rule_id: 'my_rule_id',
                exceptions_list: [
                  {
                    id: '1234',
                    list_id: 'my_list_id',
                    type: 'detection',
                    namespace_type: 'single',
                  },
                ],
              } as Rule
            }
            itemToEdit={getExceptionListItemSchemaMock()}
            showAlertCloseOptions
            onCancel={jest.fn()}
            onConfirm={jest.fn()}
          />
        </TestProviders>
      );
      const callProps = mockGetExceptionBuilderComponentLazy.mock.calls[0][0];
      await waitFor(() =>
        callProps.onChange({ exceptionItems: [...callProps.exceptionListItems] })
      );
    };

    it('disables submit while the alerts-index fields are loading and bulk close is checked', async () => {
      mockUseFetchIndex.mockImplementation(() => [true, { indexPatterns: alertsIndexStub }]);
      await renderFlyoutAndSetItems();

      fireEvent.click(screen.getByTestId('bulkCloseAlertOnAddExceptionCheckbox'));

      expect(screen.getByTestId('editExceptionConfirmButton')).toBeDisabled();
    });

    it('enables submit once the runtime-field map is resolved', async () => {
      mockUseFetchIndex.mockImplementation(() => [
        false,
        { indexPatterns: alertsIndexStub, dataView: { id: 'stub-alerts-data-view' } },
      ]);
      await renderFlyoutAndSetItems();

      fireEvent.click(screen.getByTestId('bulkCloseAlertOnAddExceptionCheckbox'));

      expect(screen.getByTestId('editExceptionConfirmButton')).not.toBeDisabled();
    });

    it('does not render the closing reason select until bulk close is checked', async () => {
      mockUseFetchIndex.mockImplementation(() => [
        false,
        { indexPatterns: alertsIndexStub, dataView: { id: 'stub-alerts-data-view' } },
      ]);
      await renderFlyoutAndSetItems();

      expect(screen.queryByTestId('exceptionFlyoutCloseReasonSelect')).not.toBeInTheDocument();
    });

    it('renders the closing reason select once bulk close is checked', async () => {
      mockUseFetchIndex.mockImplementation(() => [
        false,
        { indexPatterns: alertsIndexStub, dataView: { id: 'stub-alerts-data-view' } },
      ]);
      await renderFlyoutAndSetItems();

      fireEvent.click(screen.getByTestId('bulkCloseAlertOnAddExceptionCheckbox'));

      expect(screen.getByTestId('exceptionFlyoutCloseReasonSelect')).toBeInTheDocument();
    });
  });

  describe('when user does not have alerts privileges', () => {
    it('should NOT render bulk close alerts section when hasAlertsUpdate is false', async () => {
      mockUseAlertsPrivileges.mockReturnValue({
        hasAlertsUpdate: false,
        hasAlertsRead: false,
      });

      render(
        <TestProviders>
          <EditExceptionFlyout
            list={{
              ...getExceptionListSchemaMock(),
              type: 'detection',
              namespace_type: 'single',
              list_id: 'my_list_id',
              id: '1234',
            }}
            rule={
              {
                ...getRulesSchemaMock(),
                id: '345',
                name: 'My rule',
                rule_id: 'my_rule_id',
                exceptions_list: [
                  {
                    id: '1234',
                    list_id: 'my_list_id',
                    type: 'detection',
                    namespace_type: 'single',
                  },
                ],
              } as Rule
            }
            itemToEdit={getExceptionListItemSchemaMock()}
            showAlertCloseOptions
            onCancel={jest.fn()}
            onConfirm={jest.fn()}
          />
        </TestProviders>
      );

      const callProps = mockGetExceptionBuilderComponentLazy.mock.calls[0][0];
      await waitFor(() =>
        callProps.onChange({ exceptionItems: [...callProps.exceptionListItems] })
      );

      expect(screen.queryByTestId('bulkCloseAlertOnAddExceptionCheckbox')).not.toBeInTheDocument();
    });
  });

  describe('an item that applies to the computed columns of an ES|QL rule', () => {
    const itemToEdit = {
      ...getExceptionListItemSchemaMock(),
      applies_to: 'rule_result_fields' as const,
    };

    const renderFlyout = (item = itemToEdit) =>
      render(
        <TestProviders>
          <EditExceptionFlyout
            list={{
              ...getExceptionListSchemaMock(),
              type: 'rule_default',
              namespace_type: 'single',
              list_id: 'my_list_id',
              id: '1234',
            }}
            rule={
              {
                ...getRulesSchemaMock(),
                id: '345',
                name: 'My rule',
                rule_id: 'my_rule_id',
                type: 'esql',
                exceptions_list: [
                  {
                    id: '1234',
                    list_id: 'my_list_id',
                    type: 'rule_default',
                    namespace_type: 'single',
                  },
                ],
              } as unknown as Rule
            }
            itemToEdit={item}
            showAlertCloseOptions
            onCancel={jest.fn()}
            onConfirm={jest.fn()}
          />
        </TestProviders>
      );

    beforeEach(() => {
      mockUseFindExceptionListReferences.mockImplementation(() => [false, false, {}, jest.fn()]);
    });

    it('shows the choice of what the item applies to, with the computed columns selected, and the warning', () => {
      renderFlyout();

      expect(screen.getByTestId('exceptionAppliesTo')).toBeInTheDocument();
      expect(screen.queryByTestId('exceptionItemAppliesTo')).toBeNull();
      expect(screen.getByTestId('exceptionComputedColumnsWarning')).toBeInTheDocument();
    });

    const lastBuilderProps = () => {
      const { calls } = mockGetExceptionBuilderComponentLazy.mock;
      return calls[calls.length - 1][0];
    };

    const entriesOnScreen = [
      { id: 'e1', field: 'host.name', type: 'match', operator: 'included', value: 'a' },
      { id: 'e2', field: '', type: 'match', operator: 'included', value: '' },
    ];
    const showEntriesOnScreen = async (item: unknown) => {
      await act(async () => {
        lastBuilderProps().onChange({
          exceptionItems: [],
          exceptionItemsOnScreen: [{ ...(item as object), entries: entriesOnScreen }],
          errorExists: false,
        });
      });
    };

    it('keeps the entries on the screen when the user changes the item to the source fields', async () => {
      renderFlyout();
      await showEntriesOnScreen(itemToEdit);

      fireEvent.click(screen.getByTestId('exceptionAppliesToSourceDocuments'));

      const { appliesTo, exceptionListItems } = lastBuilderProps();
      expect(appliesTo).toBeUndefined();
      expect(exceptionListItems).toHaveLength(1);
      expect(exceptionListItems[0]).not.toHaveProperty('applies_to');
      expect(exceptionListItems[0]).toEqual(
        expect.objectContaining({ id: itemToEdit.id, item_id: itemToEdit.item_id })
      );
      expect(exceptionListItems[0].entries).toEqual(entriesOnScreen);
    });

    it('keeps the entries on the screen when the user changes it back', async () => {
      renderFlyout();
      await showEntriesOnScreen(itemToEdit);

      fireEvent.click(screen.getByTestId('exceptionAppliesToSourceDocuments'));
      await showEntriesOnScreen({ ...itemToEdit, applies_to: undefined });
      fireEvent.click(screen.getByTestId('exceptionAppliesToComputedColumns'));

      expect(lastBuilderProps()).toEqual(
        expect.objectContaining({
          appliesTo: 'rule_result_fields',
          exceptionListItems: [
            expect.objectContaining({ applies_to: 'rule_result_fields', entries: entriesOnScreen }),
          ],
        })
      );
    });

    it('updates the item with applies_to null when the user changes it to the source fields', async () => {
      const updateItems = jest.fn().mockResolvedValue([]);
      mockUseAddOrUpdateException.mockImplementation(() => [false, updateItems]);
      renderFlyout();

      fireEvent.click(screen.getByTestId('exceptionAppliesToSourceDocuments'));
      const { onChange, exceptionListItems } = lastBuilderProps();
      await act(async () => {
        onChange({
          exceptionItems: [
            { ...exceptionListItems[0], entries: getExceptionListItemSchemaMock().entries },
          ],
          errorExists: false,
        });
      });
      fireEvent.click(screen.getByTestId('editExceptionConfirmButton'));

      await waitFor(() =>
        expect(updateItems).toHaveBeenCalledWith([
          expect.objectContaining({ id: itemToEdit.id, applies_to: null }),
        ])
      );
    });

    it('updates the item with what it applies to when the user keeps it', async () => {
      const updateItems = jest.fn().mockResolvedValue([]);
      mockUseAddOrUpdateException.mockImplementation(() => [false, updateItems]);
      renderFlyout();

      const { onChange, exceptionListItems } = lastBuilderProps();
      await act(async () => {
        onChange({ exceptionItems: [...exceptionListItems], errorExists: false });
      });
      fireEvent.click(screen.getByTestId('editExceptionConfirmButton'));

      await waitFor(() =>
        expect(updateItems).toHaveBeenCalledWith([
          expect.objectContaining({ id: itemToEdit.id, applies_to: 'rule_result_fields' }),
        ])
      );
    });

    it('gives the builder the item and what it applies to', () => {
      renderFlyout();

      const { calls } = mockGetExceptionBuilderComponentLazy.mock;
      expect(calls[calls.length - 1][0]).toEqual(
        expect.objectContaining({
          appliesTo: 'rule_result_fields',
          exceptionListItems: [itemToEdit],
        })
      );
    });

    it('offers to close alerts, as for any other item', async () => {
      renderFlyout();
      const callProps = mockGetExceptionBuilderComponentLazy.mock.calls[0][0];
      await waitFor(() =>
        callProps.onChange({ exceptionItems: [...callProps.exceptionListItems] })
      );

      expect(screen.getByTestId('bulkCloseAlertOnAddExceptionCheckbox')).toBeInTheDocument();
    });

    it('shows the choice, with the source fields selected, and no warning for an item that does not say what it applies to', () => {
      renderFlyout(getExceptionListItemSchemaMock());

      expect(screen.getByTestId('exceptionAppliesTo')).toBeInTheDocument();
      expect(screen.queryByTestId('exceptionItemAppliesTo')).toBeNull();
      expect(screen.queryByTestId('exceptionComputedColumnsWarning')).toBeNull();
    });
  });
});

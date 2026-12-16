/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { waitFor, renderHook, act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FC, PropsWithChildren } from 'react';
import React from 'react';
import AllCasesSelectorModal from '.';
import type { CaseUI } from '../../../../common';
import { CaseStatuses } from '../../../../common/types/domain';
import { allCasesPermissions, renderWithTestingProviders } from '../../../common/mock';
import { useCasesToast } from '../../../common/use_cases_toast';
import { alertComment, basicCommentUnified } from '../../../containers/mock';
import { useCreateAttachments } from '../../../containers/use_create_attachments';
import { CasesContext } from '../../cases_context';
import { CasesContextStoreActionsList } from '../../cases_context/state/cases_context_reducer';
import type { AddToExistingCaseModalProps } from './use_cases_add_to_existing_case_modal';
import {
  mergeCaseAssignees,
  useCasesAddToExistingCaseModal,
} from './use_cases_add_to_existing_case_modal';
import { COMMENT_ATTACHMENT_TYPE, MAX_ASSIGNEES_PER_CASE } from '../../../../common/constants';
import { CasesPatchRequestSchema } from '../../../../common/types/api';
import { getCase, patchCase } from '../../../containers/api';
import { casesQueriesKeys } from '../../../containers/constants';
import { casesQueryClient } from '../../cases_context/query_client';
import { UnifiedAttachmentTypeRegistry } from '../../../client/attachment_framework/unified_attachment_registry';
import { useAttachEventsEBT } from '../../../analytics/use_attach_events_ebt';
import { useCasesAddToNewCaseFlyout } from '../../create/flyout/use_cases_add_to_new_case_flyout';

jest.mock('../../../analytics/use_attach_events_ebt');
jest.mock('../../../common/use_cases_toast');
jest.mock('../../../common/lib/kibana/use_application');
jest.mock('../../../containers/api', () => ({
  getCase: jest.fn(),
  patchCase: jest.fn(),
}));
jest.mock('../../../containers/use_create_attachments');
jest.mock('../../create/flyout/use_cases_add_to_new_case_flyout');
// dummy mock, will call onRowclick when rendering
jest.mock('./all_cases_selector_modal', () => {
  return {
    AllCasesSelectorModal: jest.fn(),
  };
});

const onSuccess = jest.fn();
const getAttachments = jest.fn().mockReturnValue([alertComment]);
const useCasesToastMock = useCasesToast as jest.Mock;
const useCasesAddToNewCaseFlyoutMock = useCasesAddToNewCaseFlyout as jest.Mock;
const AllCasesSelectorModalMock = AllCasesSelectorModal as unknown as jest.Mock;
const openCreateNewCaseFlyout = jest.fn();

// test component to test the hook integration
const TestComponent: React.FC<AddToExistingCaseModalProps> = (
  props: AddToExistingCaseModalProps = {}
) => {
  const hook = useCasesAddToExistingCaseModal({ onSuccess, ...props });

  const onClick = () => {
    hook.open({ getAttachments });
  };

  return <button type="button" data-test-subj="open-modal" onClick={onClick} />;
};

const useCreateAttachmentsMock = useCreateAttachments as jest.Mock;
const getCaseMock = getCase as jest.Mock;
const patchCaseMock = patchCase as jest.Mock;

const selectedCase = { id: 'test', owner: 'cases', version: 'version-1' } as CaseUI;
const createdAttachments = [basicCommentUnified];

const unifiedAttachmentTypeRegistry = new UnifiedAttachmentTypeRegistry();

describe('use cases add to existing case modal hook', () => {
  useCreateAttachmentsMock.mockReturnValue({
    mutateAsync: jest.fn().mockResolvedValue(createdAttachments),
  });

  const dispatch = jest.fn();

  const wrapper: FC<PropsWithChildren<unknown>> = ({ children }) => {
    return (
      <CasesContext.Provider
        value={{
          unifiedAttachmentTypeRegistry,
          owner: ['test'],
          permissions: allCasesPermissions(),
          basePath: '/jest',
          dispatch,
          features: {
            alerts: { read: true, all: true },
            metrics: [],
          },
          releasePhase: 'ga',
        }}
      >
        {children}
      </CasesContext.Provider>
    );
  };

  const defaultParams = () => {
    return { onSuccess };
  };

  beforeEach(() => {
    dispatch.mockReset();
    AllCasesSelectorModalMock.mockReset();
    openCreateNewCaseFlyout.mockReset();
    getCaseMock.mockReset();
    patchCaseMock.mockReset();
    useCasesAddToNewCaseFlyoutMock.mockReturnValue({
      close: jest.fn(),
      open: openCreateNewCaseFlyout,
    });
    onSuccess.mockReset();
  });

  it('should throw if called outside of a cases context', () => {
    expect(() =>
      renderHook(() => {
        useCasesAddToExistingCaseModal(defaultParams());
      })
    ).toThrow(/useCasesContext must be used within a CasesProvider and have a defined value/);
  });

  it('should dispatch the open action when invoked', () => {
    const { result } = renderHook(
      () => {
        return useCasesAddToExistingCaseModal(defaultParams());
      },
      { wrapper }
    );
    result.current.open({ getAttachments: () => [] });
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: CasesContextStoreActionsList.OPEN_ADD_TO_CASE_MODAL,
        payload: expect.objectContaining({
          hiddenStatuses: [CaseStatuses.closed],
        }),
      })
    );
  });

  it('should dispatch the close action for modal and flyout when invoked', () => {
    const { result } = renderHook(
      () => {
        return useCasesAddToExistingCaseModal(defaultParams());
      },
      { wrapper }
    );
    result.current.close();
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: CasesContextStoreActionsList.CLOSE_ADD_TO_CASE_MODAL,
      })
    );
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: CasesContextStoreActionsList.CLOSE_CREATE_CASE_FLYOUT,
      })
    );
  });

  it('should call getAttachments with the case info', async () => {
    AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
      onRowClick({ id: 'test', owner: 'cases' } as CaseUI);
      return null;
    });

    renderWithTestingProviders(<TestComponent />);
    await userEvent.click(screen.getByTestId('open-modal'));

    await waitFor(() => {
      expect(getAttachments).toHaveBeenCalledTimes(1);
    });

    expect(getAttachments).toHaveBeenCalledWith({ theCase: { id: 'test', owner: 'cases' } });
  });

  it('should forward create case flyout options when creating from the selector', async () => {
    const headerContent = <div>{'Attack discovery'}</div>;
    const initialValue = {
      description: 'Attack discovery details',
      title: 'Attack discovery title',
    };
    AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
      onRowClick();
      return null;
    });

    renderWithTestingProviders(
      <TestComponent createCaseFlyout={{ headerContent, initialValue }} />
    );
    await userEvent.click(screen.getByTestId('open-modal'));

    await waitFor(() => {
      expect(openCreateNewCaseFlyout).toHaveBeenCalledWith({
        headerContent,
        initialValue,
        getAttachments: expect.any(Function),
      });
    });
    const { getAttachments: flyoutGetAttachments } = openCreateNewCaseFlyout.mock.calls[0][0];
    expect(flyoutGetAttachments('cases')).toEqual([alertComment]);
    expect(useCasesAddToNewCaseFlyoutMock).toHaveBeenCalledWith(
      expect.objectContaining({ initialValue })
    );

    const createdCase = { id: 'created-case', owner: 'cases' } as CaseUI;
    const createCaseOnSuccess = useCasesAddToNewCaseFlyoutMock.mock.calls[0][0].onSuccess;
    act(() => {
      createCaseOnSuccess(createdCase);
    });
    expect(onSuccess).toHaveBeenCalledWith(createdCase, true);
  });

  it('should show a toaster info when no attachments are defined and noAttachmentsToaster is defined', async () => {
    AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
      onRowClick({ id: 'test', owner: 'cases' } as CaseUI);
      return null;
    });

    getAttachments.mockReturnValueOnce([]);

    const mockedToastInfo = jest.fn();
    useCasesToastMock.mockReturnValue({
      showInfoToast: mockedToastInfo,
    });

    renderWithTestingProviders(
      <TestComponent noAttachmentsToaster={{ title: 'My title', content: 'My content' }} />
    );
    await userEvent.click(screen.getByTestId('open-modal'));

    await waitFor(() => {
      expect(mockedToastInfo).toHaveBeenCalledWith('My title', 'My content');
    });
  });

  it('should show a toaster info when no attachments are defined and noAttachmentsToaster is not defined', async () => {
    AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
      onRowClick({ id: 'test', owner: 'cases' } as CaseUI);
      return null;
    });

    getAttachments.mockReturnValueOnce([]);

    const mockedToastInfo = jest.fn();
    useCasesToastMock.mockReturnValue({
      showInfoToast: mockedToastInfo,
    });

    renderWithTestingProviders(<TestComponent />);
    await userEvent.click(screen.getByTestId('open-modal'));

    await waitFor(() => {
      expect(mockedToastInfo).toHaveBeenCalledWith('No attachments added to the case', undefined);
    });
  });

  it('should call createAttachments when a case is selected and show a toast message', async () => {
    const mockBulkCreateAttachments = jest.fn().mockResolvedValue(createdAttachments);
    useCreateAttachmentsMock.mockReturnValueOnce({
      mutateAsync: mockBulkCreateAttachments,
    });

    const mockedToastSuccess = jest.fn();
    useCasesToastMock.mockReturnValue({
      showSuccessAttach: mockedToastSuccess,
    });

    AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
      onRowClick(selectedCase);
      return null;
    });

    renderWithTestingProviders(<TestComponent />);
    await userEvent.click(screen.getByTestId('open-modal'));

    await waitFor(() => {
      expect(mockBulkCreateAttachments).toHaveBeenCalledTimes(1);
    });

    expect(mockBulkCreateAttachments).toHaveBeenCalledWith({
      caseId: 'test',
      caseOwner: 'cases',
      attachments: [alertComment],
    });
    expect(mockedToastSuccess).toHaveBeenCalled();

    expect(jest.mocked(useAttachEventsEBT())).toHaveBeenCalled();
  });

  it('should report an existing case when onSuccess is called after case selection', async () => {
    const mockBulkCreateAttachments = jest.fn().mockResolvedValue(createdAttachments);

    useCreateAttachmentsMock.mockReturnValueOnce({
      mutateAsync: mockBulkCreateAttachments,
    });

    const mockedToastSuccess = jest.fn();
    useCasesToastMock.mockReturnValue({
      showSuccessAttach: mockedToastSuccess,
    });

    AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
      onRowClick(selectedCase);
      return null;
    });

    renderWithTestingProviders(<TestComponent />);
    await userEvent.click(screen.getByTestId('open-modal'));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledWith(selectedCase, false, createdAttachments);
    });
  });

  it('should show the no attachments toast and skip onSuccess when the server added nothing', async () => {
    // the server dropped every attachment as already attached
    const mockBulkCreateAttachments = jest.fn().mockResolvedValue([]);
    jest.mocked(useAttachEventsEBT()).mockClear();
    useCreateAttachmentsMock.mockReturnValueOnce({
      mutateAsync: mockBulkCreateAttachments,
    });

    const mockedToastSuccess = jest.fn();
    const mockedToastInfo = jest.fn();
    useCasesToastMock.mockReturnValue({
      showSuccessAttach: mockedToastSuccess,
      showInfoToast: mockedToastInfo,
    });

    AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
      onRowClick(selectedCase);
      return null;
    });

    renderWithTestingProviders(
      <TestComponent noAttachmentsToaster={{ title: 'Already attached', content: 'Details' }} />
    );
    await userEvent.click(screen.getByTestId('open-modal'));

    await waitFor(() => {
      expect(mockedToastInfo).toHaveBeenCalledWith('Already attached', 'Details');
    });
    expect(mockedToastSuccess).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(jest.mocked(useAttachEventsEBT())).not.toHaveBeenCalled();
  });

  it('should say the attachments are already attached by default when the server added nothing', async () => {
    useCreateAttachmentsMock.mockReturnValueOnce({
      mutateAsync: jest.fn().mockResolvedValue([]),
    });

    const mockedToastInfo = jest.fn();
    useCasesToastMock.mockReturnValue({
      showSuccessAttach: jest.fn(),
      showInfoToast: mockedToastInfo,
    });

    AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
      onRowClick(selectedCase);
      return null;
    });

    renderWithTestingProviders(<TestComponent />);
    await userEvent.click(screen.getByTestId('open-modal'));

    await waitFor(() => {
      expect(mockedToastInfo).toHaveBeenCalledWith(
        'No attachments added to the case',
        'Everything you selected is already attached to the case.'
      );
    });
  });

  it('should call onNoAttachmentsAdded when the server added nothing', async () => {
    const mockBulkCreateAttachments = jest.fn().mockResolvedValue([]);
    useCreateAttachmentsMock.mockReturnValueOnce({
      mutateAsync: mockBulkCreateAttachments,
    });

    useCasesToastMock.mockReturnValue({
      showSuccessAttach: jest.fn(),
      showInfoToast: jest.fn(),
    });

    AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
      onRowClick(selectedCase);
      return null;
    });

    const onNoAttachmentsAdded = jest.fn();
    renderWithTestingProviders(<TestComponent onNoAttachmentsAdded={onNoAttachmentsAdded} />);
    await userEvent.click(screen.getByTestId('open-modal'));

    await waitFor(() => {
      expect(onNoAttachmentsAdded).toHaveBeenCalledWith(selectedCase);
    });
  });

  it('should call onNoAttachmentsAdded when there is nothing to attach', async () => {
    AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
      onRowClick(selectedCase);
      return null;
    });

    getAttachments.mockReturnValueOnce([]);

    useCasesToastMock.mockReturnValue({
      showInfoToast: jest.fn(),
    });

    const onNoAttachmentsAdded = jest.fn();
    renderWithTestingProviders(<TestComponent onNoAttachmentsAdded={onNoAttachmentsAdded} />);
    await userEvent.click(screen.getByTestId('open-modal'));

    await waitFor(() => {
      expect(onNoAttachmentsAdded).toHaveBeenCalledWith(selectedCase);
    });
  });

  it('should not call onNoAttachmentsAdded when the server added attachments', async () => {
    const mockBulkCreateAttachments = jest.fn().mockResolvedValue(createdAttachments);
    useCreateAttachmentsMock.mockReturnValueOnce({
      mutateAsync: mockBulkCreateAttachments,
    });

    useCasesToastMock.mockReturnValue({
      showSuccessAttach: jest.fn(),
    });

    AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
      onRowClick(selectedCase);
      return null;
    });

    const onNoAttachmentsAdded = jest.fn();
    renderWithTestingProviders(<TestComponent onNoAttachmentsAdded={onNoAttachmentsAdded} />);
    await userEvent.click(screen.getByTestId('open-modal'));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledWith(selectedCase, false, createdAttachments);
    });
    expect(onNoAttachmentsAdded).not.toHaveBeenCalled();
  });

  it('should not call createAttachments nor show toast success when a case is not selected', async () => {
    const mockBulkCreateAttachments = jest.fn();
    useCreateAttachmentsMock.mockReturnValueOnce({
      mutateAsync: mockBulkCreateAttachments,
    });

    const mockedToastSuccess = jest.fn();
    useCasesToastMock.mockReturnValue({
      showSuccessAttach: mockedToastSuccess,
    });

    AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
      return null;
    });

    renderWithTestingProviders(<TestComponent />);

    await userEvent.click(screen.getByTestId('open-modal'));
    // give a small delay for the reducer to run

    act(() => {
      expect(mockBulkCreateAttachments).not.toHaveBeenCalled();
      expect(mockedToastSuccess).not.toHaveBeenCalled();
    });
  });

  it('should lazily resolve owner-dependent attachments when creating a new case from the modal', async () => {
    AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
      // user clicked "create new case" inside the "add to existing case" modal
      onRowClick(undefined);
      return null;
    });

    // an owner-dependent getAttachments, like ML's or Osquery's, that can only build
    // the correct unified attachment once the (new) case's owner is known
    const ownerDependentGetAttachments = jest
      .fn()
      .mockImplementation(({ theCase }: { theCase?: CaseUI }) => (theCase ? [alertComment] : []));

    const TestComponentWithOwnerDependentAttachments: React.FC<AddToExistingCaseModalProps> = (
      props
    ) => {
      const hook = useCasesAddToExistingCaseModal({ onSuccess, ...props });
      const onClick = () => {
        hook.open({ getAttachments: ownerDependentGetAttachments });
      };
      return <button type="button" data-test-subj="open-modal" onClick={onClick} />;
    };

    renderWithTestingProviders(<TestComponentWithOwnerDependentAttachments />);
    await userEvent.click(screen.getByTestId('open-modal'));

    await waitFor(() => {
      expect(openCreateNewCaseFlyout).toHaveBeenCalledWith({
        getAttachments: expect.any(Function),
      });
    });

    const { getAttachments: flyoutGetAttachments } = openCreateNewCaseFlyout.mock.calls[0][0];

    // the flyout only knows the owner once the case is created; the modal must
    // forward that owner back to the caller's getAttachments instead of the
    // empty array it would have eagerly resolved with theCase === undefined
    expect(flyoutGetAttachments('cases')).toEqual([alertComment]);
    expect(ownerDependentGetAttachments).toHaveBeenCalledWith({ theCase: { owner: 'cases' } });
  });

  it('should not show toast success when a case is selected with attachments and fails to update attachments', async () => {
    const mockBulkCreateAttachments = jest.fn().mockRejectedValue(new Error('Impossible'));
    useCreateAttachmentsMock.mockReturnValueOnce({
      mutateAsync: mockBulkCreateAttachments,
    });

    const mockedToast = jest.fn();
    useCasesToastMock.mockReturnValue({
      showSuccessAttach: mockedToast,
    });

    // simulate a case selected
    AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
      onRowClick({ id: 'test', owner: 'cases' } as CaseUI);
      return null;
    });

    renderWithTestingProviders(<TestComponent />);
    await userEvent.click(screen.getByTestId('open-modal'));

    await waitFor(() => {
      expect(mockBulkCreateAttachments).toHaveBeenCalledWith({
        caseId: 'test',
        caseOwner: 'cases',
        attachments: [alertComment],
      });
    });

    act(() => {
      expect(mockBulkCreateAttachments).toHaveBeenCalled();
      expect(mockedToast).not.toHaveBeenCalled();
    });
  });

  describe('merging assignees when attaching to an existing case', () => {
    const OpenWithAssignees: React.FC<{ assignees?: Array<{ uid: string }> }> = ({ assignees }) => {
      const hook = useCasesAddToExistingCaseModal({ onSuccess });
      return (
        <button
          type="button"
          data-test-subj="open-modal"
          onClick={() => hook.open({ getAttachments, assignees })}
        />
      );
    };

    it('strips identity fields from existing case assignees before calling patchCase', async () => {
      useCreateAttachmentsMock.mockReturnValueOnce({
        mutateAsync: jest.fn().mockResolvedValue(createdAttachments),
      });
      useCasesToastMock.mockReturnValue({ showSuccessAttach: jest.fn() });
      getCaseMock.mockResolvedValue({
        id: 'case-1',
        owner: 'cases',
        version: 'v-fresh-1',
        // Read-model assignees returned by getCase carry camelCased identity fields.
        assignees: [
          {
            uid: 'u-existing',
            username: 'alice',
            fullName: 'Alice',
            email: 'alice@example.com',
          },
        ],
      } as unknown as CaseUI);
      patchCaseMock.mockResolvedValue([]);

      AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
        onRowClick({ id: 'case-1', owner: 'cases', version: 'v-stale' } as CaseUI);
        return null;
      });

      renderWithTestingProviders(<OpenWithAssignees assignees={[{ uid: 'u-incoming' }]} />);
      await userEvent.click(screen.getByTestId('open-modal'));

      await waitFor(() => {
        expect(patchCaseMock).toHaveBeenCalledWith({
          caseId: 'case-1',
          version: 'v-fresh-1',
          updatedCase: {
            assignees: [{ uid: 'u-existing' }, { uid: 'u-incoming' }],
          },
        });
      });

      // Every assignee item must strictly contain only `uid` (matches server excess-key check).
      const sentAssignees = patchCaseMock.mock.calls[0][0].updatedCase.assignees;
      expect(sentAssignees.every((item: object) => Object.keys(item).join(',') === 'uid')).toBe(
        true
      );
      expect(
        CasesPatchRequestSchema.safeParse({
          cases: [{ id: 'case-1', version: 'v-fresh-1', assignees: sentAssignees }],
        }).success
      ).toBe(true);
    });

    it('patches incoming assignees onto a case that currently has no assignees', async () => {
      useCreateAttachmentsMock.mockReturnValueOnce({
        mutateAsync: jest.fn().mockResolvedValue(createdAttachments),
      });
      useCasesToastMock.mockReturnValue({ showSuccessAttach: jest.fn() });
      getCaseMock.mockResolvedValue({
        id: 'case-2',
        owner: 'cases',
        version: 'v-2',
        assignees: [],
      } as unknown as CaseUI);
      patchCaseMock.mockResolvedValue([]);

      AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
        onRowClick({ id: 'case-2', owner: 'cases', version: 'v-2' } as CaseUI);
        return null;
      });

      renderWithTestingProviders(<OpenWithAssignees assignees={[{ uid: 'u-incoming' }]} />);
      await userEvent.click(screen.getByTestId('open-modal'));

      await waitFor(() => {
        expect(patchCaseMock).toHaveBeenCalledWith({
          caseId: 'case-2',
          version: 'v-2',
          updatedCase: { assignees: [{ uid: 'u-incoming' }] },
        });
      });
    });

    it('skips patchCase when all incoming assignees are already on the case', async () => {
      useCreateAttachmentsMock.mockReturnValueOnce({
        mutateAsync: jest.fn().mockResolvedValue(createdAttachments),
      });
      useCasesToastMock.mockReturnValue({ showSuccessAttach: jest.fn() });
      getCaseMock.mockResolvedValue({
        id: 'case-3',
        owner: 'cases',
        version: 'v-3',
        assignees: [{ uid: 'u-1', username: 'alice' }],
      } as unknown as CaseUI);

      AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
        onRowClick({ id: 'case-3', owner: 'cases', version: 'v-3' } as CaseUI);
        return null;
      });

      renderWithTestingProviders(<OpenWithAssignees assignees={[{ uid: 'u-1' }]} />);
      await userEvent.click(screen.getByTestId('open-modal'));

      await waitFor(() => {
        expect(onSuccess).toHaveBeenCalled();
      });
      expect(getCaseMock).toHaveBeenCalledWith({ caseId: 'case-3' });
      expect(patchCaseMock).not.toHaveBeenCalled();
    });

    it('refetches and retries patchCase once on a 409 version conflict', async () => {
      useCreateAttachmentsMock.mockReturnValueOnce({
        mutateAsync: jest.fn().mockResolvedValue(createdAttachments),
      });
      useCasesToastMock.mockReturnValue({ showSuccessAttach: jest.fn() });
      getCaseMock
        .mockResolvedValueOnce({
          id: 'case-4',
          owner: 'cases',
          version: 'v-old',
          assignees: [{ uid: 'u-1', username: 'alice' }],
        } as unknown as CaseUI)
        .mockResolvedValueOnce({
          id: 'case-4',
          owner: 'cases',
          version: 'v-new',
          assignees: [
            { uid: 'u-1', username: 'alice' },
            { uid: 'u-concurrent', username: 'bob' },
          ],
        } as unknown as CaseUI);
      patchCaseMock.mockRejectedValueOnce({ body: { statusCode: 409 } }).mockResolvedValueOnce([]);

      AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
        onRowClick({ id: 'case-4', owner: 'cases', version: 'v-old' } as CaseUI);
        return null;
      });

      renderWithTestingProviders(<OpenWithAssignees assignees={[{ uid: 'u-incoming' }]} />);
      await userEvent.click(screen.getByTestId('open-modal'));

      await waitFor(() => {
        expect(patchCaseMock).toHaveBeenCalledTimes(2);
      });
      expect(patchCaseMock).toHaveBeenLastCalledWith({
        caseId: 'case-4',
        version: 'v-new',
        updatedCase: {
          assignees: [{ uid: 'u-1' }, { uid: 'u-concurrent' }, { uid: 'u-incoming' }],
        },
      });
    });
  });

  describe('adding a comment when attaching to an existing case', () => {
    const OpenWithComment: React.FC<{ comment?: string }> = ({ comment }) => {
      const hook = useCasesAddToExistingCaseModal({ onSuccess });
      return (
        <button
          type="button"
          data-test-subj="open-modal"
          onClick={() => hook.open({ getAttachments, comment })}
        />
      );
    };

    it('creates a comment attachment and invalidates case queries when attachments are added to an existing case', async () => {
      const mutateAsync = jest.fn().mockResolvedValue(createdAttachments);
      useCreateAttachmentsMock.mockReturnValueOnce({ mutateAsync });
      useCasesToastMock.mockReturnValue({ showSuccessAttach: jest.fn() });
      const invalidateSpy = jest
        .spyOn(casesQueryClient, 'invalidateQueries')
        .mockResolvedValue(undefined);

      AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
        onRowClick({ id: 'case-comment-1', owner: 'cases', version: 'v-1' } as CaseUI);
        return null;
      });

      renderWithTestingProviders(<OpenWithComment comment={'### Summary\n\nFindings text'} />);
      await userEvent.click(screen.getByTestId('open-modal'));

      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledTimes(2);
      });
      expect(mutateAsync).toHaveBeenNthCalledWith(1, {
        caseId: 'case-comment-1',
        caseOwner: 'cases',
        attachments: [alertComment],
      });
      expect(mutateAsync).toHaveBeenNthCalledWith(2, {
        caseId: 'case-comment-1',
        caseOwner: 'cases',
        attachments: [
          { type: COMMENT_ATTACHMENT_TYPE, data: { content: '### Summary\n\nFindings text' } },
        ],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: casesQueriesKeys.case('case-comment-1'),
      });
      invalidateSpy.mockRestore();
    });

    it('does not create a comment when all attachments were already on the case', async () => {
      const mutateAsync = jest.fn().mockResolvedValue([]);
      useCreateAttachmentsMock.mockReturnValueOnce({ mutateAsync });
      useCasesToastMock.mockReturnValue({
        showInfoToast: jest.fn(),
        showSuccessAttach: jest.fn(),
      });

      AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
        onRowClick({ id: 'case-comment-2', owner: 'cases', version: 'v-1' } as CaseUI);
        return null;
      });

      renderWithTestingProviders(<OpenWithComment comment="Investigation summary" />);
      await userEvent.click(screen.getByTestId('open-modal'));

      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledTimes(1);
      });
    });

    it('does not add a comment attachment when clicking Create new case from the modal', async () => {
      AllCasesSelectorModalMock.mockImplementation(({ onRowClick }) => {
        onRowClick(undefined);
        return null;
      });

      renderWithTestingProviders(<OpenWithComment comment="Investigation summary" />);
      await userEvent.click(screen.getByTestId('open-modal'));

      await waitFor(() => {
        expect(openCreateNewCaseFlyout).toHaveBeenCalledTimes(1);
      });
      const { getAttachments: flyoutGetAttachments } = openCreateNewCaseFlyout.mock.calls[0][0];
      expect(flyoutGetAttachments('cases')).toEqual([alertComment]);
    });
  });
});

describe('mergeCaseAssignees', () => {
  it('merges new assignees without duplicates, strips identity fields to uid-only, preserves existing order, and caps at MAX_ASSIGNEES_PER_CASE', () => {
    const existing = [
      { uid: 'u-1', username: 'alice', full_name: 'Alice', email: 'alice@example.com' },
      { uid: 'u-2', username: 'bob', fullName: 'Bob', email: 'bob@example.com' } as {
        uid: string;
      },
    ];
    const incoming = [{ uid: 'u-2' }, { uid: 'u-3' }, { uid: 'u-4' }];
    const merged = mergeCaseAssignees(existing, incoming);
    expect(merged).toEqual([{ uid: 'u-1' }, { uid: 'u-2' }, { uid: 'u-3' }, { uid: 'u-4' }]);
    expect(merged?.every((item) => Object.keys(item).join(',') === 'uid')).toBe(true);

    const manyIncoming = Array.from({ length: MAX_ASSIGNEES_PER_CASE + 5 }, (_, i) => ({
      uid: `extra-${i}`,
    }));
    const capped = mergeCaseAssignees(existing, manyIncoming);
    expect(capped).toHaveLength(MAX_ASSIGNEES_PER_CASE);
    expect(capped?.[0]).toEqual({ uid: 'u-1' });
    expect(capped?.[1]).toEqual({ uid: 'u-2' });
  });
});

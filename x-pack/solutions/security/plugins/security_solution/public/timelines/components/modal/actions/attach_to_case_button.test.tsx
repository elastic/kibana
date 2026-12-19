/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { openAddToExistingCaseModalMock } from '@kbn/cases-plugin/public/mocks';
import { SECURITY_TIMELINE_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';
import { useKibana } from '../../../../common/lib/kibana';
import { mockTimelineModel, TestProviders } from '../../../../common/mock';
import { AttachToCaseButton } from './attach_to_case_button';
import { SecurityPageName } from '../../../../../common/constants';
import { TimelineStatusEnum, TimelineTypeEnum } from '../../../../../common/api/timeline';

jest.mock('../../../../common/components/link_to', () => {
  const original = jest.requireActual('../../../../common/components/link_to');
  return {
    ...original,
    useFormatUrl: jest.fn().mockReturnValue({
      formatUrl: jest.fn(),
      search: '',
    }),
  };
});
const mockSelectTimeline = jest.fn();
jest.mock('react-redux-v7', () => {
  const original = jest.requireActual('react-redux-v7');
  return {
    ...original,
    useDispatch: () => jest.fn(),
    useSelector: () => mockSelectTimeline(),
  };
});
jest.mock('../../../../common/lib/kibana');

const useKibanaMock = useKibana as jest.Mocked<typeof useKibana>;

const renderAttachToCaseButton = () =>
  render(
    <TestProviders>
      <AttachToCaseButton timelineId={'timeline-1'} />
    </TestProviders>
  );

describe('AttachToCaseButton', () => {
  const navigateToApp = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockSelectTimeline.mockReturnValue(mockTimelineModel);
    useKibanaMock().services.application.navigateToApp = navigateToApp;
    useKibanaMock().services.cases.config = {
      ...useKibanaMock().services.cases.config,
      attachmentsEnabled: false,
    };
  });

  it('should render a single button that is not a dropdown', () => {
    const { getByTestId, queryByTestId } = renderAttachToCaseButton();

    const button = getByTestId('timeline-modal-attach-to-case-button');

    expect(button).toBeInTheDocument();
    expect(button).toHaveTextContent('Attach to case');
    expect(queryByTestId('timeline-modal-attach-timeline-to-new-case')).toBeNull();
    expect(queryByTestId('timeline-modal-attach-timeline-to-existing-case')).toBeNull();
  });

  it('is enabled for a saved timeline', () => {
    const { getByTestId } = renderAttachToCaseButton();

    expect(getByTestId('timeline-modal-attach-to-case-button')).toBeEnabled();
  });

  it('is disabled for a draft timeline', () => {
    mockSelectTimeline.mockReturnValue({
      ...mockTimelineModel,
      status: TimelineStatusEnum.draft,
    });
    const { getByTestId } = renderAttachToCaseButton();

    expect(getByTestId('timeline-modal-attach-to-case-button')).toBeDisabled();
  });

  it('is disabled for a never-saved timeline, and its tooltip anchor explains why', async () => {
    mockSelectTimeline.mockReturnValue({
      ...mockTimelineModel,
      status: TimelineStatusEnum.active,
      savedObjectId: null,
    });
    const { getByTestId, findByText } = renderAttachToCaseButton();

    const button = getByTestId('timeline-modal-attach-to-case-button');
    expect(button).toBeDisabled();

    // A disabled button gets no pointer events, so EUI anchors the tooltip on its wrapper.
    await userEvent.hover(button.parentElement as HTMLElement);
    expect(
      await findByText('Save the timeline before you attach it to a case.')
    ).toBeInTheDocument();
  });

  it('is disabled for a timeline template, and its tooltip anchor explains why', async () => {
    mockSelectTimeline.mockReturnValue({
      ...mockTimelineModel,
      timelineType: TimelineTypeEnum.template,
    });
    const { getByTestId, findByText } = renderAttachToCaseButton();

    const button = getByTestId('timeline-modal-attach-to-case-button');
    expect(button).toBeDisabled();

    await userEvent.hover(button.parentElement as HTMLElement);
    expect(await findByText("You can't attach a timeline template to a case.")).toBeInTheDocument();
  });

  describe('legacy flow (attachments framework disabled)', () => {
    it('navigates to the create case page when creating a case from the modal', async () => {
      useKibanaMock().services.cases.ui.getAllCasesSelectorModal = jest
        .fn()
        .mockImplementation(({ onRowClick }) => {
          onRowClick();
          return <></>;
        });

      const { getByTestId } = renderAttachToCaseButton();

      await userEvent.click(getByTestId('timeline-modal-attach-to-case-button'));

      expect(navigateToApp).toHaveBeenCalledWith('securitySolutionUI', {
        path: '/create',
        deepLinkId: SecurityPageName.case,
      });
    });

    it('opens modal and navigates to the case page when selecting a case in the modal', async () => {
      useKibanaMock().services.cases.ui.getAllCasesSelectorModal = jest
        .fn()
        .mockImplementation(({ onRowClick }) => {
          onRowClick({ id: 'case-id' });
          return <></>;
        });

      const { getByTestId } = renderAttachToCaseButton();

      await userEvent.click(getByTestId('timeline-modal-attach-to-case-button'));

      expect(navigateToApp).toHaveBeenCalledWith('securitySolutionUI', {
        path: '/case-id',
        deepLinkId: SecurityPageName.case,
      });
    });

    it('does not invoke the unified attachments hook', async () => {
      const { getByTestId } = renderAttachToCaseButton();

      await userEvent.click(getByTestId('timeline-modal-attach-to-case-button'));

      expect(openAddToExistingCaseModalMock).not.toHaveBeenCalled();
    });
  });

  describe('unified flow (attachments framework enabled)', () => {
    beforeEach(() => {
      useKibanaMock().services.cases.config = {
        ...useKibanaMock().services.cases.config,
        attachmentsEnabled: true,
      };
    });

    it('opens the cases add-to-existing modal with a getAttachments returning the timeline attachment', async () => {
      const { getByTestId } = renderAttachToCaseButton();

      await userEvent.click(getByTestId('timeline-modal-attach-to-case-button'));

      expect(openAddToExistingCaseModalMock).toHaveBeenCalledTimes(1);
      const args = openAddToExistingCaseModalMock.mock.calls[0][0];
      expect(args.getAttachments()).toEqual([
        {
          type: SECURITY_TIMELINE_ATTACHMENT_TYPE,
          attachmentId: mockTimelineModel.savedObjectId,
          metadata: { title: mockTimelineModel.title },
        },
      ]);
      expect(navigateToApp).not.toHaveBeenCalled();
    });

    it('does not render the legacy cases selector modal', async () => {
      const legacyModal = jest.fn().mockImplementation(() => <div data-test-subj="legacy-modal" />);
      useKibanaMock().services.cases.ui.getAllCasesSelectorModal = legacyModal;

      const { getByTestId, queryByTestId } = renderAttachToCaseButton();

      await userEvent.click(getByTestId('timeline-modal-attach-to-case-button'));

      expect(legacyModal).not.toHaveBeenCalled();
      expect(queryByTestId('legacy-modal')).toBeNull();
    });
  });
});

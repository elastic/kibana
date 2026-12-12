/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { CaseAttachmentsWithoutOwner } from '../../types';
import {
  COMMENT_ATTACHMENT_TYPE,
  SECURITY_ALERT_ATTACHMENT_TYPE,
} from '../../../common/constants/attachments';
import {
  useAddAttachmentToExistingCaseTransaction,
  useCreateCaseWithAttachmentsTransaction,
} from './use_cases_transactions';

const mockAddLabels = vi.fn();
const mockStartTransaction = vi.fn(() => ({ addLabels: mockAddLabels }));
vi.mock('./use_start_transaction', () => {
  const mockedModule = {
    useStartTransaction: () => ({
      startTransaction: mockStartTransaction,
    }),
  };
  return { ...mockedModule, default: mockedModule };
});

const appId = 'testAppId';

const singleAttachments: CaseAttachmentsWithoutOwner = [
  { type: SECURITY_ALERT_ATTACHMENT_TYPE, attachmentId: 'someAlertId' },
];

const bulkAttachments: CaseAttachmentsWithoutOwner = [
  { type: SECURITY_ALERT_ATTACHMENT_TYPE, attachmentId: ['someAlertId', 'someAlertId2'] },
  { type: SECURITY_ALERT_ATTACHMENT_TYPE, attachmentId: ['someAlertId3'] },
  { type: COMMENT_ATTACHMENT_TYPE, data: { content: 'someComment' } },
];

const renderUseCreateCaseWithAttachmentsTransaction = () =>
  renderHook(useCreateCaseWithAttachmentsTransaction);

const renderUseAddAttachmentToExistingCaseTransaction = () =>
  renderHook(useAddAttachmentToExistingCaseTransaction);

describe('cases transactions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('useCreateCaseWithAttachmentsTransaction', () => {
    it('should call createCase transaction', () => {
      const { result } = renderUseCreateCaseWithAttachmentsTransaction();

      result.current.startTransaction({ appId });

      expect(mockStartTransaction).toHaveBeenCalledWith(`Cases [${appId}] createCase`);
      expect(mockAddLabels).not.toHaveBeenCalled();
    });

    it('should call addAttachmentToNewCase transaction', () => {
      const { result } = renderUseCreateCaseWithAttachmentsTransaction();

      result.current.startTransaction({ appId, attachments: singleAttachments });

      expect(mockStartTransaction).toHaveBeenCalledWith(`Cases [${appId}] addAttachmentToNewCase`);
      expect(mockAddLabels).not.toHaveBeenCalled();
    });

    it('should call bulkAddAttachmentsToNewCase transaction', () => {
      const { result } = renderUseCreateCaseWithAttachmentsTransaction();

      result.current.startTransaction({ appId, attachments: bulkAttachments });

      expect(mockStartTransaction).toHaveBeenCalledWith(
        `Cases [${appId}] bulkAddAttachmentsToNewCase`
      );
      expect(mockAddLabels).toHaveBeenCalledWith({ alert_count: 3 });
    });

    it('should not start any transactions if the app ID is not defined', () => {
      const { result } = renderUseCreateCaseWithAttachmentsTransaction();

      result.current.startTransaction();

      expect(mockStartTransaction).not.toHaveBeenCalled();
      expect(mockAddLabels).not.toHaveBeenCalled();
    });
  });

  describe('useAddAttachmentToExistingCaseTransaction', () => {
    it('should call addAttachmentToExistingCase transaction', () => {
      const { result } = renderUseAddAttachmentToExistingCaseTransaction();

      result.current.startTransaction({ appId, attachments: singleAttachments });

      expect(mockStartTransaction).toHaveBeenCalledWith(
        `Cases [${appId}] addAttachmentToExistingCase`
      );
      expect(mockAddLabels).not.toHaveBeenCalled();
    });

    it('should call bulkAddAttachmentsToExistingCase transaction', () => {
      const { result } = renderUseAddAttachmentToExistingCaseTransaction();

      result.current.startTransaction({ appId, attachments: bulkAttachments });

      expect(mockStartTransaction).toHaveBeenCalledWith(
        `Cases [${appId}] bulkAddAttachmentsToExistingCase`
      );
      expect(mockAddLabels).toHaveBeenCalledWith({ alert_count: 3 });
    });

    it('should not start any transactions if the app ID is not defined', () => {
      const { result } = renderUseAddAttachmentToExistingCaseTransaction();

      result.current.startTransaction({ attachments: bulkAttachments });

      expect(mockStartTransaction).not.toHaveBeenCalled();
      expect(mockAddLabels).not.toHaveBeenCalled();
    });
  });
});

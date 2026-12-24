/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';

import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { noop } from 'lodash';
import type { CasePostRequest } from '../../../../common/types/api';
import * as i18n from '../translations';
import type { CaseUI } from '../../../../common/ui/types';
import { CreateCaseForm } from '../form';
import type { UseCreateAttachments } from '../../../containers/use_create_attachments';
import type { CaseAttachmentsWithoutOwner } from '../../../types';

export interface CreateCaseFlyoutProps {
  afterCaseCreated?: (
    theCase: CaseUI,
    createAttachments: UseCreateAttachments['mutate']
  ) => Promise<void>;
  onClose?: () => void;
  onSuccess?: (theCase: CaseUI) => void;
  attachments?: CaseAttachmentsWithoutOwner;
  /**
   * Alternative to `attachments` when the correct attachment type depends on the
   * case owner chosen by the user. Called with the created case's owner after the
   * case is saved. Mutually exclusive with `attachments` — prefer this form when
   * the consumer cannot determine the owner at attachment-build time.
   */
  getAttachments?: (owner: string) => CaseAttachmentsWithoutOwner;
  headerContent?: React.ReactNode;
  initialValue?: Pick<CasePostRequest, 'title' | 'description'>;
}

export const CreateCaseFlyout = React.memo<CreateCaseFlyoutProps>(
  ({
    afterCaseCreated,
    attachments,
    getAttachments,
    headerContent,
    initialValue,
    onClose,
    onSuccess,
  }) => {
    const { euiTheme } = useEuiTheme();
    const handleCancel = onClose || noop;
    const handleOnSuccess = onSuccess || noop;
    const [actionsEl, setActionsEl] = useState<HTMLDivElement | null>(null);

    return (
      <>
        <ReactQueryDevtools initialIsOpen={false} />
        <EuiFlyout
          onClose={handleCancel}
          session="never"
          tour-step="create-case-flyout"
          aria-label={i18n.CREATE_CASE_LABEL}
          data-test-subj="create-case-flyout"
        >
          <EuiFlyoutHeader data-test-subj="create-case-flyout-header" hasBorder>
                <EuiTitle size="s">
              <h2>{i18n.CREATE_CASE_TITLE}</h2>
            </EuiTitle>
            {headerContent}
          </EuiFlyoutHeader>
          <EuiFlyoutBody
            css={css`
              && .euiFlyoutBody__overflow {
                overflow-y: auto;
                overflow-x: hidden;
              }

              && .euiFlyoutBody__overflowContent {
                display: block;
                padding: ${euiTheme.size.l};
                height: auto;
              }
            `}
          >
            <div
              css={css`
                width: 100%;
              `}
            >
              <CreateCaseForm
                afterCaseCreated={afterCaseCreated}
                attachments={attachments}
                getAttachments={getAttachments}
                onCancel={handleCancel}
                onSuccess={handleOnSuccess}
                withSteps={false}
                initialValue={initialValue}
                actionsInFooter
                actionsContainer={actionsEl}
              />
            </div>
          </EuiFlyoutBody>
          <EuiFlyoutFooter>
            <div ref={setActionsEl} data-test-subj="create-case-flyout-footer" />
          </EuiFlyoutFooter>
        </EuiFlyout>
      </>
    );
  }
);

CreateCaseFlyout.displayName = 'CreateCaseFlyout';

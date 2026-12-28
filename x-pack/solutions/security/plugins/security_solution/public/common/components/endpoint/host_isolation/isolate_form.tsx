/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChangeEventHandler, ReactNode } from 'react';
import React, { memo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiFormRow,
  EuiText,
  EuiTextArea,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { MissingEncryptionKeyCallout } from '../../../../management/components/missing_encryption_key_callout';
import { CANCEL, COMMENT, COMMENT_PLACEHOLDER, CONFIRM } from './translations';

export interface EndpointIsolatedFormProps {
  hostName: string;
  onCancel: () => void;
  onConfirm: () => void;
  onChange: (changes: { comment: string }) => void;
  comment?: string;
  /** Any additional message to be appended to the default one */
  messageAppend?: ReactNode;
  /** If true, then `Confirm` and `Cancel` buttons will be disabled, and `Confirm` button will loading loading style */
  isLoading?: boolean;
  /**
   * When provided, Cancel and Confirm render into this node (the flyout footer)
   * instead of inline under the comment field. `null` hides them until the node mounts.
   */
  actionsContainer?: HTMLElement | null;
}

export const IsolationFormActions = ({
  actionsContainer,
  isLoading,
  onCancel,
  onConfirm,
}: {
  actionsContainer?: HTMLElement | null;
  isLoading: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) => {
  const inFooter = actionsContainer !== undefined;
  const actions = (
    <EuiFlexGroup
      alignItems="center"
      justifyContent="flexEnd"
      gutterSize={inFooter ? 's' : 'l'}
      responsive={false}
    >
      <EuiFlexItem grow={false}>
        <EuiButtonEmpty
          onClick={onCancel}
          disabled={isLoading}
          data-test-subj="hostIsolateCancelButton"
        >
          {CANCEL}
        </EuiButtonEmpty>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButton
          fill
          onClick={onConfirm}
          disabled={isLoading}
          isLoading={isLoading}
          data-test-subj="hostIsolateConfirmButton"
        >
          {CONFIRM}
        </EuiButton>
      </EuiFlexItem>
    </EuiFlexGroup>
  );

  if (actionsContainer) {
    return createPortal(actions, actionsContainer);
  }

  if (inFooter) {
    return null;
  }

  return actions;
};

export const EndpointIsolateForm = memo<EndpointIsolatedFormProps>(
  ({
    hostName,
    onCancel,
    onConfirm,
    onChange,
    comment = '',
    messageAppend,
    isLoading = false,
    actionsContainer,
  }) => {
    const handleCommentChange: ChangeEventHandler<HTMLTextAreaElement> = useCallback(
      (event) => {
        onChange({ comment: event.target.value });
      },
      [onChange]
    );

    return (
      <>
        <MissingEncryptionKeyCallout />
        <EuiForm data-test-subj="endpointHostIsolationForm">
          <EuiFormRow fullWidth>
            <EuiText size="s">
              <p>
                <FormattedMessage
                  id="xpack.securitySolution.endpoint.hostIsolation.isolateThisHost"
                  defaultMessage="Isolate host {hostName} from network."
                  values={{ hostName: <b>{hostName}</b> }}
                />
                <br />
              </p>
              <p>
                <FormattedMessage
                  id="xpack.securitySolution.endpoint.hostIsolation.isolateThisHostAbout"
                  defaultMessage="Isolating a host will disconnect it from the network. The host will only be able to communicate with the Kibana platform."
                />{' '}
                {messageAppend}
              </p>
            </EuiText>
          </EuiFormRow>

          <EuiFormRow label={COMMENT} fullWidth>
            <EuiTextArea
              data-test-subj="host_isolation_comment"
              fullWidth
              placeholder={COMMENT_PLACEHOLDER}
              value={comment}
              onChange={handleCommentChange}
            />
          </EuiFormRow>

          {actionsContainer === undefined && (
            <EuiFormRow fullWidth>
              <IsolationFormActions
                isLoading={isLoading}
                onCancel={onCancel}
                onConfirm={onConfirm}
              />
            </EuiFormRow>
          )}
          {actionsContainer !== undefined && (
            <IsolationFormActions
              actionsContainer={actionsContainer}
              isLoading={isLoading}
              onCancel={onCancel}
              onConfirm={onConfirm}
            />
          )}
        </EuiForm>
      </>
    );
  }
);

EndpointIsolateForm.displayName = 'EndpointIsolateForm';

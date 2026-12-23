/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChangeEventHandler } from 'react';
import React, { memo, useCallback } from 'react';
import { EuiForm, EuiFormRow, EuiText, EuiTextArea } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { MissingEncryptionKeyCallout } from '../../../../management/components/missing_encryption_key_callout';
import { COMMENT, COMMENT_PLACEHOLDER, UNISOLATE, ISOLATED } from './translations';
import { IsolationFormActions, type EndpointIsolatedFormProps } from './isolate_form';

export const EndpointUnisolateForm = memo<EndpointIsolatedFormProps>(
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
                  id="xpack.securitySolution.endpoint.hostIsolation.unIsolateThisHost"
                  defaultMessage="{hostName} is currently {isolated}. Are you sure you want to {unisolate} this host?"
                  values={{
                    hostName: <b>{hostName}</b>,
                    isolated: <b>{ISOLATED}</b>,
                    unisolate: <b>{UNISOLATE}</b>,
                  }}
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

          {actionsContainer === undefined ? (
            <EuiFormRow fullWidth>
              <IsolationFormActions
                isLoading={isLoading}
                onCancel={onCancel}
                onConfirm={onConfirm}
              />
            </EuiFormRow>
          ) : (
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

EndpointUnisolateForm.displayName = 'EndpointUnisolateForm';

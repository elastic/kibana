/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useRef, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiPanel,
  EuiText,
  EuiTextArea,
  useEuiTheme,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { isMac } from '@kbn/shared-ux-utility';
import { MAX_TEXT_LENGTH } from '@kbn/significant-events-schema';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { useStartInvestigation } from '../../../data/investigations/use_start_investigation';
import {
  isNightshiftSetUp,
  useInvestigatorServiceAccount,
} from '../../../data/service_accounts/use_investigator_service_account';
import { useKibana } from '../../../hooks/use_kibana';

const labels = {
  input: i18n.translate('xpack.nightshift.homepageV2.startInvestigation.inputLabel', {
    defaultMessage: 'What should nightshift investigate?',
  }),
  placeholder: i18n.translate('xpack.nightshift.homepageV2.startInvestigation.placeholder', {
    defaultMessage:
      "For example, why is checkout latency up? Or what caused last night's error spike?",
  }),
  shortcut: i18n.translate('xpack.nightshift.homepageV2.startInvestigation.shortcut', {
    defaultMessage: 'Press {keyboardShortcut} to start the investigation.',
    values: { keyboardShortcut: isMac ? '⌘ + Enter' : 'Ctrl + Enter' },
  }),
  submit: i18n.translate('xpack.nightshift.homepageV2.startInvestigation.submit', {
    defaultMessage: 'Investigate',
  }),
};

/**
 * The prompt under the status tiles that starts a manual investigation. It shows once the space
 * is set up, for users who can start investigations.
 */
export const StartInvestigationBox = (): React.ReactElement | null => {
  const { euiTheme } = useEuiTheme();
  const { application, nightshiftInvestigations } = useKibana().services;
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);
  const serviceAccount = useInvestigatorServiceAccount();
  const [message, setMessage] = useState('');
  const { startInvestigation, isStarting } = useStartInvestigation({
    onStarted: () => setMessage(''),
  });
  const submitButtonRef = useRef<HTMLButtonElement | null>(null);

  const trimmedMessage = message.trim();
  const canSubmit = trimmedMessage.length > 0 && !isStarting;

  // The shortcut clicks the button, so both ways to submit send the same click event.
  const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submitButtonRef.current?.click();
    }
  }, []);

  // A failed status read does not hide the box: only a space known to need the setup does.
  const needsSetup =
    serviceAccount.isLoading ||
    (serviceAccount.isSuccess && !isNightshiftSetUp(serviceAccount.data));
  if (!canManage || nightshiftInvestigations?.investigationsClient == null || needsSetup) {
    return null;
  }

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="m"
      data-test-subj="nightshiftHomepageV2StartInvestigation"
      css={css`
        margin-top: ${euiTheme.size.m};
      `}
    >
      <EuiFormRow label={labels.input} fullWidth>
        <EuiTextArea
          data-test-subj="nightshiftHomepageV2StartInvestigationInput"
          disabled={isStarting}
          fullWidth
          maxLength={MAX_TEXT_LENGTH}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={labels.placeholder}
          resize="vertical"
          rows={2}
          value={message}
        />
      </EuiFormRow>
      <EuiFlexGroup
        gutterSize="m"
        alignItems="center"
        justifyContent="spaceBetween"
        responsive={false}
        css={css`
          margin-top: ${euiTheme.size.s};
        `}
      >
        <EuiFlexItem>
          <EuiText size="xs" color="subdued">
            {labels.shortcut}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            buttonRef={submitButtonRef}
            data-test-subj="nightshiftHomepageV2StartInvestigationSubmit"
            disabled={!canSubmit}
            fill
            iconType="productAgent"
            isLoading={isStarting}
            onClick={() => startInvestigation(trimmedMessage)}
            size="s"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.START_INVESTIGATION,
              element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2,
            })}
          >
            {labels.submit}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};

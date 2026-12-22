/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useRef, useState } from 'react';
import copy from 'copy-to-clipboard';
import { EuiButtonEmpty, EuiToolTip, type EuiToolTipRef } from '@elastic/eui';
import type { IBasePath } from '@kbn/core-http-browser';
import { formatProposalForCopy, formatProposalForCopyAsHtml } from './format_proposal_for_copy';
import { APPROVAL_MODAL_TRANSLATIONS } from './translations';
import type { ApprovalProposal } from './types';

export interface CopyProposalButtonProps {
  proposal: ApprovalProposal;
  basePath?: IBasePath;
  'data-test-subj'?: string;
}

/**
 * Copies the whole proposal, as HTML for apps that paste formatting (Slack, documents) and as
 * markdown text for the rest (see {@link formatProposalForCopy}). Its tooltip confirms the copy.
 */
export const CopyProposalButton = memo<CopyProposalButtonProps>(
  ({ proposal, basePath, 'data-test-subj': dataTestSubj }) => {
    const [tooltip, setTooltip] = useState(APPROVAL_MODAL_TRANSLATIONS.copyTooltip);
    const tooltipRef = useRef<EuiToolTipRef>(null);

    const onClick = useCallback(() => {
      const options = { basePath, origin: window.location.origin };
      const text = formatProposalForCopy(proposal, options);
      const copied = copy(formatProposalForCopyAsHtml(proposal, options), {
        format: 'text/html',
        onCopy: (clipboardData) => (clipboardData as DataTransfer).setData('text/plain', text),
      });
      setTooltip(
        copied ? APPROVAL_MODAL_TRANSLATIONS.copiedTooltip : APPROVAL_MODAL_TRANSLATIONS.copyFailed
      );
      tooltipRef.current?.showToolTip();
    }, [proposal, basePath]);

    const resetTooltip = useCallback(() => setTooltip(APPROVAL_MODAL_TRANSLATIONS.copyTooltip), []);

    return (
      <EuiToolTip
        ref={tooltipRef}
        content={tooltip}
        onMouseOut={resetTooltip}
        onBlur={resetTooltip}
      >
        <EuiButtonEmpty
          size="xs"
          iconType="copy"
          flush="both"
          onClick={onClick}
          data-test-subj={dataTestSubj}
        >
          {APPROVAL_MODAL_TRANSLATIONS.copyButton}
        </EuiButtonEmpty>
      </EuiToolTip>
    );
  }
);

CopyProposalButton.displayName = 'CopyProposalButton';

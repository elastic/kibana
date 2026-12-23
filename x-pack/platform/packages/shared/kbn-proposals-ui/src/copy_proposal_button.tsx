/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { EuiButtonEmpty, EuiToolTip, type EuiToolTipRef } from '@elastic/eui';
import type { IBasePath } from '@kbn/core-http-browser';
import type { copyProposal } from './copy_proposal';
import { APPROVAL_MODAL_TRANSLATIONS } from './translations';
import type { ApprovalProposal } from './types';

type CopyProposal = typeof copyProposal;

let copyProposalPromise: Promise<CopyProposal> | undefined;

// The formatter and its markdown renderer stay out of the page-load bundle until a button renders.
const loadCopyProposal = (): Promise<CopyProposal> => {
  copyProposalPromise ??= import('./copy_proposal').then(
    ({ copyProposal: loaded }) => loaded,
    (error) => {
      copyProposalPromise = undefined;
      throw error;
    }
  );
  return copyProposalPromise;
};

export interface CopyProposalButtonProps {
  proposal: ApprovalProposal;
  basePath?: IBasePath;
  'data-test-subj'?: string;
}

/**
 * Copies the whole proposal, as HTML for apps that paste formatting (Slack, documents) and as
 * markdown text for the rest (see {@link copyProposal}). Its tooltip confirms the copy.
 */
export const CopyProposalButton = memo<CopyProposalButtonProps>(
  ({ proposal, basePath, 'data-test-subj': dataTestSubj }) => {
    const [tooltip, setTooltip] = useState(APPROVAL_MODAL_TRANSLATIONS.copyTooltip);
    const tooltipRef = useRef<EuiToolTipRef>(null);
    const copyProposalRef = useRef<CopyProposal>();

    // Loads ahead of the click, because browsers only allow writing to the clipboard during it.
    useEffect(() => {
      loadCopyProposal().then(
        (loaded) => {
          copyProposalRef.current = loaded;
        },
        () => {}
      );
    }, []);

    const onClick = useCallback(() => {
      const options = { basePath, origin: window.location.origin };
      const showResult = (copied: boolean) => {
        setTooltip(
          copied
            ? APPROVAL_MODAL_TRANSLATIONS.copiedTooltip
            : APPROVAL_MODAL_TRANSLATIONS.copyFailed
        );
        tooltipRef.current?.showToolTip();
      };

      const { current: loaded } = copyProposalRef;
      if (loaded) {
        showResult(loaded(proposal, options));
        return;
      }
      loadCopyProposal().then(
        (copyNow) => showResult(copyNow(proposal, options)),
        () => showResult(false)
      );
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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useState } from 'react';
import {
  EuiBadge,
  EuiLink,
  EuiPopover,
  EuiPopoverTitle,
  EuiText,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { CoreStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { getCaseRouteTarget, type LinkedCaseSummary } from './use_cases_by_conversation_ids';

export interface LinkedCasesBadgeProps {
  cases: readonly LinkedCaseSummary[];
}

/**
 * Displays a compact badge indicating an investigation is already linked to one or more Cases.
 * Clicking a single-case badge navigates straight to the case; multiple cases open a popover
 * listing clickable links to each linked case.
 */
export const LinkedCasesBadge = memo<LinkedCasesBadgeProps>(({ cases }) => {
  const {
    services: { application },
  } = useKibana<CoreStart>();
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const popoverTitleId = useGeneratedHtmlId({ prefix: 'investigationLinkedCasesTitle' });

  const openCase = useCallback(
    (linkedCase: LinkedCaseSummary) => {
      const { appId, path } = getCaseRouteTarget(linkedCase.owner, linkedCase.id);
      void application.navigateToApp(appId, { path });
    },
    [application]
  );

  const getCaseHref = useCallback(
    (linkedCase: LinkedCaseSummary) => {
      const { appId, path } = getCaseRouteTarget(linkedCase.owner, linkedCase.id);
      return application.getUrlForApp(appId, { path });
    },
    [application]
  );

  if (cases.length === 0) {
    return null;
  }

  if (cases.length === 1) {
    const [singleCase] = cases;
    const tooltip = i18n.translate('xpack.agenticInvestigations.linkedCases.singleTooltip', {
      defaultMessage: 'In case: {title}',
      values: { title: singleCase.title },
    });
    const label = i18n.translate('xpack.agenticInvestigations.linkedCases.singleLabel', {
      defaultMessage: 'In case',
    });

    return (
      <EuiToolTip content={tooltip}>
        <EuiBadge
          color="hollow"
          iconType="casesApp"
          onClick={() => openCase(singleCase)}
          onClickAriaLabel={tooltip}
          data-test-subj="investigationLinkedCasesBadge"
        >
          {label}
        </EuiBadge>
      </EuiToolTip>
    );
  }

  const label = i18n.translate('xpack.agenticInvestigations.linkedCases.multipleLabel', {
    defaultMessage: '{count} cases',
    values: { count: cases.length },
  });
  const ariaLabel = i18n.translate('xpack.agenticInvestigations.linkedCases.multipleAriaLabel', {
    defaultMessage: 'View {count} linked cases',
    values: { count: cases.length },
  });
  const popoverTitle = i18n.translate('xpack.agenticInvestigations.linkedCases.popoverTitle', {
    defaultMessage: 'Linked cases',
  });

  return (
    <EuiPopover
      aria-labelledby={popoverTitleId}
      isOpen={isPopoverOpen}
      closePopover={() => setIsPopoverOpen(false)}
      anchorPosition="downLeft"
      button={
        <EuiBadge
          color="hollow"
          iconType="casesApp"
          onClick={() => setIsPopoverOpen((prev) => !prev)}
          onClickAriaLabel={ariaLabel}
          data-test-subj="investigationLinkedCasesBadge"
        >
          {label}
        </EuiBadge>
      }
      data-test-subj="investigationLinkedCasesPopover"
    >
      <EuiPopoverTitle id={popoverTitleId}>{popoverTitle}</EuiPopoverTitle>
      <div css={{ maxInlineSize: '20rem' }}>
        <EuiText size="xs">
          <ul css={{ margin: 0, paddingInlineStart: '1rem' }}>
            {cases.map((linkedCase) => (
              <li key={linkedCase.id}>
                <EuiLink
                  href={getCaseHref(linkedCase)}
                  onClick={(event: React.MouseEvent) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                      return;
                    }
                    event.preventDefault();
                    setIsPopoverOpen(false);
                    openCase(linkedCase);
                  }}
                  data-test-subj={`investigationLinkedCaseLink-${linkedCase.id}`}
                >
                  {linkedCase.title}
                </EuiLink>
              </li>
            ))}
          </ul>
        </EuiText>
      </div>
    </EuiPopover>
  );
});

LinkedCasesBadge.displayName = 'LinkedCasesBadge';

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { EuiLink, EuiSpacer } from '@elastic/eui';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type { ApplicationStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { getCaseRouteTarget, type LinkedCaseSummary } from './use_cases_by_conversation_ids';

export interface AlreadyInCaseCalloutProps {
  linkedCases: readonly LinkedCaseSummary[];
  application: ApplicationStart;
  onNavigate?: () => void;
}

/**
 * Warning callout rendered in the Create Case flyout header when the investigation is already
 * attached to one or more cases, helping analysts avoid creating duplicate cases.
 */
export const AlreadyInCaseCallout = memo<AlreadyInCaseCalloutProps>(
  ({ linkedCases, application, onNavigate }) => {
    if (linkedCases.length === 0) {
      return null;
    }

    const title = i18n.translate('xpack.agenticInvestigations.addToCase.alreadyInCaseTitle', {
      defaultMessage:
        '{count, plural, one {This investigation is already attached to a case} other {This investigation is already attached to # cases}}',
      values: { count: linkedCases.length },
    });

    return (
      <>
        <EuiSpacer size="s" />
        <KbnWarningCallout
          announceOnMount
          size="s"
          title={title}
          data-test-subj="createCaseAlreadyLinkedCallout"
        >
          <ul css={{ marginBottom: 0 }}>
            {linkedCases.map((linkedCase) => {
              const { appId, path } = getCaseRouteTarget(linkedCase.owner, linkedCase.id);
              const href = application.getUrlForApp(appId, { path });
              return (
                <li key={linkedCase.id}>
                  <EuiLink
                    href={href}
                    onClick={() => onNavigate?.()}
                    data-test-subj={`createCaseExistingCaseLink-${linkedCase.id}`}
                  >
                    {linkedCase.title}
                  </EuiLink>
                </li>
              );
            })}
          </ul>
        </KbnWarningCallout>
      </>
    );
  }
);

AlreadyInCaseCallout.displayName = 'AlreadyInCaseCallout';

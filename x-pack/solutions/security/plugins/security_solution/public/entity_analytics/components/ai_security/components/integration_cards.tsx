/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCard, EuiFlexGroup, EuiFlexItem, EuiHealth, EuiTitle } from '@elastic/eui';
import { useKibana } from '../../../../common/lib/kibana';
import type { AiSecuritySource } from '../queries/source_queries';
import { AI_SECURITY_SOURCES } from '../queries/source_queries';
import {
  OPEN_INTEGRATION,
  SOURCE_CLAUDE_CODE_ADDS,
  SOURCE_CURSOR_ADDS,
  SOURCE_ENDPOINT_ADDS,
  SOURCE_NOT_SENDING,
  SOURCE_SENDING,
  SOURCES_TITLE,
} from '../translations';
import { SourceIcon } from './source_badge';
import { SOURCE_CONFIG } from './source_badge_config';

export const INTEGRATION_CARDS_TEST_ID = 'aiSecurityIntegrationCards';

/** What each source adds. The package name is the one Fleet knows the integration by, so its page is at `detail/<name>`. */
const SOURCE_ADDS: Readonly<Record<AiSecuritySource, string>> = {
  endpoint: SOURCE_ENDPOINT_ADDS,
  claude_code: SOURCE_CLAUDE_CODE_ADDS,
  cursor: SOURCE_CURSOR_ADDS,
};

export interface IntegrationCardsProps {
  /** Whether each source sent data to this space. A source not in the map hasn't been read. */
  readonly sendingData: ReadonlyMap<AiSecuritySource, boolean>;
}

/** The three integrations that feed the page, what each adds, and whether this space has data from it. */
export const IntegrationCards = ({ sendingData }: IntegrationCardsProps) => {
  const { application } = useKibana().services;
  return (
    <div data-test-subj={INTEGRATION_CARDS_TEST_ID}>
      <EuiTitle size="xs">
        <h4>{SOURCES_TITLE}</h4>
      </EuiTitle>
      <EuiFlexGroup gutterSize="m" wrap responsive={false} css={{ marginTop: 8 }}>
        {AI_SECURITY_SOURCES.map((source) => {
          const { name } = SOURCE_CONFIG[source];
          const adds = SOURCE_ADDS[source];
          const sending = sendingData.get(source);
          return (
            <EuiFlexItem key={source} css={{ minWidth: 260 }}>
              <EuiCard
                textAlign="left"
                titleSize="xs"
                hasBorder
                icon={<SourceIcon source={source} size="l" />}
                title={name}
                description={adds}
                href={application.getUrlForApp('integrations', {
                  path: `/detail/${source}/overview`,
                })}
                footer={
                  sending === undefined ? undefined : (
                    <EuiHealth color={sending ? 'success' : 'subdued'} textSize="xs">
                      {sending ? SOURCE_SENDING : SOURCE_NOT_SENDING}
                    </EuiHealth>
                  )
                }
                aria-label={`${name}. ${OPEN_INTEGRATION}`}
                data-test-subj={`aiSecurityIntegrationCard-${source}`}
              />
            </EuiFlexItem>
          );
        })}
      </EuiFlexGroup>
    </div>
  );
};

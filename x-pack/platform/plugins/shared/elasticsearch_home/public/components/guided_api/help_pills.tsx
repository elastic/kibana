/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useTelemetryId } from '../../context';

export const HelpPills = () => {
  const { euiTheme } = useEuiTheme();
  const getTelemetryId = useTelemetryId();
  const [openId, setOpenId] = useState<string | null>(null);
  const pills = [
    {
      id: 'semanticSearch',
      label: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.semanticSearchPillLabel', {
        defaultMessage: 'What is semantic search?',
      }),
      content: i18n.translate(
        'xpack.elasticsearchHome.guidedApiWizard.semanticSearchPillDescription',
        {
          defaultMessage:
            'You query your data by asking a question in plain language. Results are ranked by meaning, not just matching words.',
        }
      ),
    },
    {
      id: 'hybridSearch',
      label: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.hybridSearchPillLabel', {
        defaultMessage: 'What is hybrid search?',
      }),
      content: i18n.translate(
        'xpack.elasticsearchHome.guidedApiWizard.hybridSearchPillDescription',
        {
          defaultMessage:
            'Combine semantic and keyword search in a single query to get the precision of exact matches with the relevance of meaning-based search.',
        }
      ),
    },
  ];

  return (
    <EuiFlexGroup
      gutterSize="s"
      responsive={false}
      wrap
      data-test-subj="elasticsearchHomeGuidedApiPills"
    >
      {pills.map((pill) => (
        <EuiFlexItem grow={false} key={pill.id}>
          <EuiPopover
            button={
              <EuiBadge
                iconType={openId === pill.id ? 'cross' : 'plus'}
                iconSide="left"
                fill={openId === pill.id}
                color="hollow"
                onClick={() => setOpenId(openId === pill.id ? null : pill.id)}
                onClickAriaLabel={i18n.translate(
                  'xpack.elasticsearchHome.guidedApiWizard.pillToggleAriaLabel',
                  {
                    defaultMessage: 'Show more about {label}',
                    values: { label: pill.label },
                  }
                )}
                data-test-subj={`elasticsearchHomeGuidedApiPill-${pill.id}`}
                data-telemetry-id={getTelemetryId(`guidedApi-pill-${pill.id}`)}
              >
                {pill.label}
              </EuiBadge>
            }
            isOpen={openId === pill.id}
            closePopover={() => setOpenId(null)}
            panelPaddingSize="m"
            panelStyle={{ maxWidth: euiTheme.base * 22.5 }}
            anchorPosition="downLeft"
            aria-label={pill.label}
          >
            <EuiText size="s">
              <p>{pill.content}</p>
            </EuiText>
          </EuiPopover>
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
};

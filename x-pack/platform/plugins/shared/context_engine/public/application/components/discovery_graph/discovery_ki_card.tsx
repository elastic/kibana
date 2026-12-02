/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useCallback } from 'react';
import type { KiListItem } from '../../../../common/http_api/knowledge_indicators';
import { KI_DOC_QUERY_PARAM, getKnowledgeDocumentPath } from '../../paths';
import { useNavigation } from '../../hooks/use_navigation';
import { KiFormattedDate } from '../ki/shared/ki_formatted_date';
import { KiStatusBadge } from '../ki/shared/ki_status_badge';
import { KiTypeDisplay } from '../ki/shared/ki_type_display';
import { getKiDisplayTitle } from '../ki/list/list_ki_helpers';

const openDocumentLabel = i18n.translate('xpack.contextEngine.discoveryGraph.kiCard.openDocument', {
  defaultMessage: 'Open document',
});

const updatedAtLabel = i18n.translate('xpack.contextEngine.discoveryGraph.kiCard.updatedAt', {
  defaultMessage: 'Updated',
});

export interface DiscoveryKiCardProps {
  ki: KiListItem;
  aiIndexId: string;
  onClose: () => void;
}

export const DiscoveryKiCard = ({
  ki,
  aiIndexId,
  onClose,
}: DiscoveryKiCardProps): React.ReactElement => {
  const { navigateToContextEngine } = useNavigation();
  const title = getKiDisplayTitle(ki.title);

  const handleOpenDocument = useCallback(() => {
    navigateToContextEngine(getKnowledgeDocumentPath(aiIndexId, ki.index), {
      [KI_DOC_QUERY_PARAM]: ki.id,
    });
  }, [aiIndexId, ki.id, ki.index, navigateToContextEngine]);

  return (
    <EuiFlyout
      ownFocus={false}
      size="s"
      onClose={onClose}
      data-test-subj="contextDiscoveryKiCard"
      aria-labelledby="contextDiscoveryKiCardTitle"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id="contextDiscoveryKiCardTitle">{title}</h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiFlexGroup gutterSize="s" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <KiTypeDisplay as="badge" type={ki.type} data-test-subj="contextDiscoveryKiCardType" />
          </EuiFlexItem>
          {ki.status !== 'active' ? (
            <EuiFlexItem grow={false}>
              <KiStatusBadge status={ki.status} data-test-subj="contextDiscoveryKiCardStatus" />
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
        {ki.updated_at ? (
          <>
            <EuiSpacer size="m" />
            <EuiText size="s" color="subdued">
              <p>
                {updatedAtLabel}{' '}
                <span data-test-subj="contextDiscoveryKiCardUpdated">
                  <KiFormattedDate value={ki.updated_at} />
                </span>
              </p>
            </EuiText>
          </>
        ) : null}
        <EuiSpacer size="l" />
        <EuiButton
          fill
          size="s"
          iconType="document"
          onClick={handleOpenDocument}
          data-test-subj="contextDiscoveryKiCardOpenDocument"
        >
          {openDocumentLabel}
        </EuiButton>
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};

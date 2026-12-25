/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useCallback } from 'react';
import type {
  KiConnectionEnd,
  KiDocument,
} from '../../../../../../common/http_api/knowledge_indicators';
import { useKi } from '../../../../hooks/use_ki';
import { formatKiTypeLabel } from '../../../../utils/ki_display';
import { getErrorMessage } from '../../../../utils/get_error_message';
import {
  KiConnectionsSection,
  type KiConnectionLinkProps,
} from '../../../ki/view/connections/ki_connections_section';
import { kiLabelCapitalizeCss } from '../../../ki/shared/ki_type_display';
import { getKiConnectionDestination } from '../../graph/edges/get_ki_connection_destination';
import { GROUP_COLORS, GROUPS, LEVELS } from '../../graph/levels';
import type { DiscoveryEdge, DiscoveryLayout, KiNode } from '../../types';
import { DetailsHeader } from '../shared/header';
import { DetailsUpdatedAt } from '../shared/updated_at';

const KI_DESCRIPTION_MAX_LENGTH = 220;

const closeLabel = i18n.translate('xpack.contextEngine.discoveryGraph.details.close', {
  defaultMessage: 'Close',
});

export const getKiDetailsDescription = (document: KiDocument | undefined): string | undefined => {
  if (document === undefined) {
    return undefined;
  }

  const { description, content } = document;
  if (typeof description === 'string' && description.length > 0) {
    return description;
  }

  if (typeof content === 'string' && content.length > 0) {
    if (content.length > KI_DESCRIPTION_MAX_LENGTH) {
      return `${content.slice(0, KI_DESCRIPTION_MAX_LENGTH - 1)}…`;
    }
    return content;
  }

  return undefined;
};

const getTypeLabel = (
  document: KiDocument | undefined,
  layout: DiscoveryLayout,
  kiNode: KiNode
): string | undefined => {
  const parentLabel =
    kiNode.parentId === undefined ? undefined : layout.byId.get(kiNode.parentId)?.label;
  if (parentLabel !== undefined) {
    return parentLabel;
  }

  const docType = document?.type;
  if (typeof docType === 'string' && docType.length > 0) {
    return formatKiTypeLabel(docType);
  }

  return undefined;
};

const getGroupTypeBadgeLabel = (
  document: KiDocument | undefined,
  layout: DiscoveryLayout,
  kiNode: KiNode
): string | undefined => {
  const groupSingularLabel = GROUPS.find(({ id }) => id === kiNode.groupId)?.getSingularLabel();
  const typeLabel = getTypeLabel(document, layout, kiNode);

  if (groupSingularLabel === undefined || typeLabel === undefined) {
    return undefined;
  }

  return `${groupSingularLabel} · ${typeLabel}`;
};

interface KiViewProps {
  aiIndexId: string;
  kiNode: KiNode;
  layout: DiscoveryLayout;
  onNavigate: (destination: DiscoveryEdge['destination']) => void;
  onClose: () => void;
}

export const KiView = ({
  aiIndexId,
  kiNode,
  layout,
  onNavigate,
  onClose,
}: KiViewProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const groupColor = GROUP_COLORS[kiNode.groupId](euiTheme);
  const { id: kiId } = kiNode.ki;

  const { ki, isLoading, error } = useKi({ aiIndexId, kiId });

  const document = ki?.document;
  const title = document?.title ?? kiNode.label;
  const badgeLabel = getGroupTypeBadgeLabel(document, layout, kiNode);
  const descriptionText = getKiDetailsDescription(document);

  const getConnectionLinkProps = useCallback(
    (connectionEnd: KiConnectionEnd): KiConnectionLinkProps | undefined => {
      const destination = getKiConnectionDestination(connectionEnd, layout);
      return destination === undefined ? undefined : { onClick: () => onNavigate(destination) };
    },
    [layout, onNavigate]
  );

  const summary = (
    <>
      {badgeLabel !== undefined ? (
        <EuiBadge color="hollow" css={kiLabelCapitalizeCss}>
          {badgeLabel}
        </EuiBadge>
      ) : null}{' '}
      {document?.updated_at !== undefined ? <DetailsUpdatedAt value={document.updated_at} /> : null}
    </>
  );

  return (
    <div data-test-subj="contextDiscoveryGraphDetailsKi">
      <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
        <EuiFlexItem>
          <DetailsHeader
            title={title}
            shape={{ shape: LEVELS.ki.shape, color: groupColor }}
            summary={summary}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiToolTip content={closeLabel} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="cross"
              aria-label={closeLabel}
              data-test-subj="contextDiscoveryGraphDetailsKiClose"
              onClick={onClose}
            />
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>

      {isLoading ? (
        <>
          <EuiSpacer size="s" />
          <EuiSkeletonText lines={2} size="s" />
        </>
      ) : null}

      {!isLoading && error !== undefined ? (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs" color="danger" data-test-subj="contextDiscoveryGraphDetailsKiError">
            {getErrorMessage(error)}
          </EuiText>
        </>
      ) : null}

      {!isLoading && error === undefined && descriptionText !== undefined ? (
        <>
          <EuiSpacer size="s" />
          <EuiText size="s">
            <p>{descriptionText}</p>
          </EuiText>
        </>
      ) : null}

      <EuiSpacer size="m" />
      <KiConnectionsSection
        aiIndexId={aiIndexId}
        kiId={kiId}
        getConnectionLinkProps={getConnectionLinkProps}
      />
    </div>
  );
};

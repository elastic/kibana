/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { EuiSkeletonText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';
import { kiLabelCapitalizeCss } from '../../../../ki/shared/ki_type_display';
import { useKi } from '../../../../../hooks/use_ki';
import type { GetKiResponse } from '../../../../../../../common/http_api/knowledge_indicators';
import { HoverCardError } from './hover_card_error';
import { HoverCardHeader } from './hover_card_header';
import { type HoverCardBodyProps, getParentLabel } from './hover_card_context';

const loadErrorMessage = i18n.translate(
  'xpack.contextEngine.discoveryGraph.hoverCard.kiLoadErrorMessage',
  { defaultMessage: 'Unable to load connections' }
);

interface KiConnectionsProps {
  kiDocument: GetKiResponse | undefined;
  isLoading: boolean;
}

const KiConnections = ({
  kiDocument,
  isLoading,
}: KiConnectionsProps): React.ReactElement | null => {
  const { euiTheme } = useEuiTheme();

  if (isLoading) {
    return (
      <EuiSkeletonText
        lines={1}
        size="xs"
        data-test-subj="contextDiscoveryGraphHoverCardConnectionsSkeleton"
        css={css({ width: `calc(${euiTheme.size.xxxl} * 2)` })}
      />
    );
  }

  if (kiDocument === undefined) {
    return null;
  }

  return (
    <FormattedMessage
      id="xpack.contextEngine.discoveryGraph.hoverCard.kiConnectionCountDescription"
      defaultMessage="{count, plural, one {# connection} other {# connections}}"
      values={{ count: kiDocument.resolved_references.length }}
    />
  );
};

interface KiSubtitleProps extends KiConnectionsProps {
  typeLabel: string | undefined;
}

const KiSubtitle = ({ typeLabel, ...connectionsProps }: KiSubtitleProps): React.ReactElement => {
  const connections = <KiConnections {...connectionsProps} />;
  const hasConnections = connectionsProps.isLoading || connectionsProps.kiDocument !== undefined;

  if (typeLabel === undefined) {
    return connections;
  }

  const typeLabelNode = <span css={kiLabelCapitalizeCss}>{typeLabel}</span>;

  if (!hasConnections) {
    return typeLabelNode;
  }

  return (
    <FormattedMessage
      id="xpack.contextEngine.discoveryGraph.hoverCard.kiSubtitleWithConnectionsDescription"
      defaultMessage="{typeLabel} · {connections}"
      values={{ typeLabel: typeLabelNode, connections }}
    />
  );
};

export const KiCardBody = ({ node, layout, aiIndexId }: HoverCardBodyProps): React.ReactElement => {
  const { ki } = node;
  const {
    ki: kiDocument,
    isLoading,
    error,
  } = useKi({
    aiIndexId,
    kiId: ki?.id ?? '',
    index: ki?.index ?? '',
    enabled: ki !== undefined,
    retry: 0,
  });

  return (
    <>
      <HoverCardHeader
        title={node.label}
        level="ki"
        subtitle={
          <KiSubtitle
            typeLabel={getParentLabel(layout, node)}
            kiDocument={kiDocument}
            // A disabled query reports loading forever.
            isLoading={ki !== undefined && isLoading}
          />
        }
      />
      {error !== undefined ? <HoverCardError message={loadErrorMessage} /> : null}
    </>
  );
};

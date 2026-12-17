/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { EuiFlexGroup, EuiFlexItem, EuiSkeletonText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';
import { useKi } from '../../../../../hooks/use_ki';
import type { DiscoveryNode } from '../../../types';
import { CapitalizedLabel } from './capitalized_label';
import { countKiConnections } from './count_ki_connections';
import { HoverCardError } from './hover_card_error';
import { HoverCardHeader } from './hover_card_header';
import type { HoverCardBodyProps } from './hover_card_context';
import { useHoverCardSource, useParentLabel } from './hover_card_context';

const loadErrorMessage = i18n.translate(
  'xpack.contextEngine.discoveryGraph.hoverCard.kiLoadErrorMessage',
  { defaultMessage: 'Unable to load connections' }
);

interface KiConnectionsProps {
  title: string;
  typeLabel: string | undefined;
  ki: NonNullable<DiscoveryNode['ki']>;
}

const KiCardWithConnections = ({
  title,
  typeLabel,
  ki,
}: KiConnectionsProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { aiIndexId } = useHoverCardSource();

  const {
    ki: kiDocument,
    isLoading,
    error,
  } = useKi({ aiIndexId, kiId: ki.id, index: ki.index, retry: 0 });

  const connectionsSkeletonWidth = css({
    width: `calc(${euiTheme.size.xxxl} * 2)`,
  });

  const subtitle = (() => {
    if (isLoading) {
      return (
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          {typeLabel !== undefined ? (
            <EuiFlexItem grow={false}>
              <CapitalizedLabel>{typeLabel}</CapitalizedLabel> ·
            </EuiFlexItem>
          ) : null}
          <EuiFlexItem grow={false} css={connectionsSkeletonWidth}>
            <EuiSkeletonText
              lines={1}
              size="xs"
              data-test-subj="contextDiscoveryGraphHoverCardConnectionsSkeleton"
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      );
    }

    if (typeLabel === undefined) {
      return null;
    }

    if (kiDocument === undefined) {
      return <CapitalizedLabel>{typeLabel}</CapitalizedLabel>;
    }

    return (
      <FormattedMessage
        id="xpack.contextEngine.discoveryGraph.hoverCard.kiSubtitleWithConnectionsDescription"
        defaultMessage="{typeLabel} · {connectionCount, plural, one {# connection} other {# connections}}"
        values={{
          typeLabel: <CapitalizedLabel>{typeLabel}</CapitalizedLabel>,
          connectionCount: countKiConnections(kiDocument.document.references),
        }}
      />
    );
  })();

  return (
    <>
      <HoverCardHeader title={title} subtitle={subtitle} />
      {error !== undefined ? <HoverCardError message={loadErrorMessage} /> : null}
    </>
  );
};

export const KiCardBody = ({ node }: HoverCardBodyProps): React.ReactElement => {
  const typeLabel = useParentLabel(node);
  const { ki } = node;

  if (ki === undefined) {
    return (
      <HoverCardHeader
        title={node.label}
        subtitle={typeLabel === undefined ? null : <CapitalizedLabel>{typeLabel}</CapitalizedLabel>}
      />
    );
  }

  return <KiCardWithConnections title={node.label} typeLabel={typeLabel} ki={ki} />;
};

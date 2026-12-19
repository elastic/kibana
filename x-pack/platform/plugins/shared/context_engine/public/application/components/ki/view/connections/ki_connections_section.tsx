/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiAccordion,
  EuiButtonEmpty,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useMemo, useState } from 'react';
import { MAX_KI_CONNECTIONS } from '../../../../../../common/constants';
import type { KiConnection } from '../../../../../../common/http_api/knowledge_indicators';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../../../common/telemetry';
import { useKiConnections } from '../../../../hooks/use_ki_connections';
import { useSelectedKi } from '../../../../hooks/use_selected_ki';
import { KiStatusBadge } from '../../shared/ki_status_badge';
import { useKiViewerStyles } from '../ki_viewer_styles';
import { splitKiConnections, type KiConnectionGroup } from './ki_connections_helpers';

interface KiConnectionsSectionProps {
  aiIndexId: string;
  kiId: string;
  /** The open document's title, which an incoming group names as the object of its relation. */
  kiTitle: string;
}

const COLLAPSED_ITEMS_COUNT = 3;

type KiLinkPropsGetter = ReturnType<typeof useSelectedKi>['getKiLinkProps'];

interface KiConnectionItemProps {
  connection: KiConnection;
  getKiLinkProps: KiLinkPropsGetter;
  linkTestSubj: string;
}

const KiConnectionItem = ({ connection, getKiLinkProps, linkTestSubj }: KiConnectionItemProps) => {
  const { relationship, ki } = connection;
  const text = ki.title || ki.id;
  const badge =
    ki.status !== undefined && ki.status !== 'active' ? (
      <>
        {' '}
        <KiStatusBadge status={ki.status} data-test-subj="contextKiConnectionsStatus" />
      </>
    ) : null;

  if (ki.index === undefined) {
    return (
      <span className="eui-textBreakWord" title={relationship.title}>
        {text}
        {badge}
      </span>
    );
  }

  return (
    <span className="eui-textBreakWord">
      <EuiLink
        {...getKiLinkProps({ id: ki.id, index: ki.index })}
        title={relationship.title}
        data-test-subj={linkTestSubj}
        {...getEbtProps({
          element: CONTEXT_ENGINE_UI_EBT.element.viewKiPage,
          action: CONTEXT_ENGINE_UI_EBT.action.viewKi.OPEN_CONNECTION,
        })}
      >
        {text}
      </EuiLink>
      {badge}
    </span>
  );
};

interface KiConnectionGroupItemsProps {
  connections: KiConnection[];
  getKiLinkProps: KiLinkPropsGetter;
  linkTestSubj: string;
}

const KiConnectionGroupItems = ({
  connections,
  getKiLinkProps,
  linkTestSubj,
}: KiConnectionGroupItemsProps) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const listId = useGeneratedHtmlId({ prefix: 'contextKiConnectionsGroupList' });
  const collapsedHiddenCount = connections.length - COLLAPSED_ITEMS_COUNT;
  const visibleConnections = isExpanded ? connections : connections.slice(0, COLLAPSED_ITEMS_COUNT);

  return (
    <div data-test-subj="contextKiConnectionsGroup">
      <EuiFlexGroup id={listId} direction="column" gutterSize="xs" responsive={false}>
        {visibleConnections.map((connection) => (
          <EuiFlexItem
            key={`${connection.relationship.index}:${connection.relationship.id}`}
            grow={false}
          >
            <KiConnectionItem
              connection={connection}
              getKiLinkProps={getKiLinkProps}
              linkTestSubj={linkTestSubj}
            />
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
      {collapsedHiddenCount > 0 ? (
        <>
          <EuiSpacer size="xs" />
          <EuiButtonEmpty
            size="xs"
            flush="left"
            onClick={() => setIsExpanded((expanded) => !expanded)}
            aria-expanded={isExpanded}
            aria-controls={listId}
            data-test-subj="contextKiConnectionsToggle"
          >
            {isExpanded
              ? i18n.translate('xpack.contextEngine.viewKi.connections.showLess', {
                  defaultMessage: 'Show less',
                })
              : i18n.translate('xpack.contextEngine.viewKi.connections.showMore', {
                  defaultMessage: 'Show {count} more',
                  values: { count: collapsedHiddenCount },
                })}
          </EuiButtonEmpty>
        </>
      ) : null}
    </div>
  );
};

const KiConnectionGroupTitle = ({
  group,
  kiTitle,
}: {
  group: KiConnectionGroup;
  kiTitle: string;
}) => {
  const { label, direction, typeLabel } = group;
  return (
    <>
      {direction === 'incoming' ? (
        <FormattedMessage
          id="xpack.contextEngine.viewKi.connections.incomingRelation"
          defaultMessage="{relation} {title}"
          values={{ relation: label, title: kiTitle }}
        />
      ) : (
        label
      )}
      {typeLabel !== undefined ? (
        <EuiText size="xs" color="subdued">
          {typeLabel}
        </EuiText>
      ) : null}
    </>
  );
};

const COLUMN_WIDTHS: [number, number] = [1, 3];

/** The relationships that link the open fact or entity, as links to the documents at the other end. */
export const KiConnectionsSection = ({ aiIndexId, kiId, kiTitle }: KiConnectionsSectionProps) => {
  const styles = useKiViewerStyles();
  const connectionsId = useGeneratedHtmlId({ prefix: 'contextKiConnections' });
  const mentionsId = useGeneratedHtmlId({ prefix: 'contextKiMentions' });
  const { getKiLinkProps } = useSelectedKi();
  const { connections, truncated, isLoading, error } = useKiConnections({ aiIndexId, kiId });
  const { connected, mentions } = useMemo(() => splitKiConnections(connections), [connections]);

  const connectedItems = useMemo(
    () =>
      connected.map((group) => ({
        title: <KiConnectionGroupTitle group={group} kiTitle={kiTitle} />,
        description: (
          <KiConnectionGroupItems
            connections={group.connections}
            getKiLinkProps={getKiLinkProps}
            linkTestSubj="contextKiConnectionsLink"
          />
        ),
      })),
    [connected, getKiLinkProps, kiTitle]
  );

  const mentionItems = useMemo(
    () =>
      mentions.map((group) => ({
        title: group.typeLabel,
        description: (
          <KiConnectionGroupItems
            connections={group.connections}
            getKiLinkProps={getKiLinkProps}
            linkTestSubj="contextKiMentionsLink"
          />
        ),
      })),
    [mentions, getKiLinkProps]
  );
  const mentionCount = mentions.reduce((count, group) => count + group.connections.length, 0);

  const renderConnected = () => {
    if (isLoading) {
      return <EuiSkeletonText lines={2} data-test-subj="contextKiConnectionsLoading" />;
    }
    if (error) {
      return (
        <EuiText size="s" color="danger" data-test-subj="contextKiConnectionsError">
          <FormattedMessage
            id="xpack.contextEngine.viewKi.connections.error"
            defaultMessage="Unable to load connections."
          />
        </EuiText>
      );
    }
    if (connected.length === 0) {
      return (
        <EuiText size="s" color="subdued" data-test-subj="contextKiConnectionsEmpty">
          <FormattedMessage
            id="xpack.contextEngine.viewKi.connections.empty"
            defaultMessage="No connections yet."
          />
        </EuiText>
      );
    }
    return (
      <>
        <EuiDescriptionList
          type="column"
          compressed
          columnWidths={COLUMN_WIDTHS}
          listItems={connectedItems}
          data-test-subj="contextKiConnectionsList"
        />
        {truncated ? (
          <>
            <EuiSpacer size="s" />
            <EuiText size="xs" color="subdued" data-test-subj="contextKiConnectionsTruncated">
              <FormattedMessage
                id="xpack.contextEngine.viewKi.connections.truncated"
                defaultMessage="Showing the first {count, number} connections."
                values={{ count: MAX_KI_CONNECTIONS }}
              />
            </EuiText>
          </>
        ) : null}
      </>
    );
  };

  return (
    <>
      <EuiAccordion
        id={connectionsId}
        initialIsOpen
        css={styles.details}
        buttonContent={
          <EuiText size="s" css={styles.detailsTitle}>
            <FormattedMessage
              id="xpack.contextEngine.viewKi.connections.title"
              defaultMessage="Connected to"
            />
          </EuiText>
        }
        data-test-subj="contextKiConnectionsSection"
      >
        <EuiSpacer size="m" />
        {renderConnected()}
      </EuiAccordion>

      {mentions.length > 0 ? (
        <EuiAccordion
          id={mentionsId}
          initialIsOpen={false}
          css={styles.details}
          buttonContent={
            <EuiText size="s" css={styles.detailsTitle}>
              <FormattedMessage
                id="xpack.contextEngine.viewKi.connections.mentionsTitle"
                defaultMessage="Mentioned in {count, plural, one {# fact} other {# facts}}"
                values={{ count: mentionCount }}
              />
            </EuiText>
          }
          data-test-subj="contextKiMentionsSection"
        >
          <EuiSpacer size="m" />
          <EuiDescriptionList
            type="column"
            compressed
            columnWidths={COLUMN_WIDTHS}
            listItems={mentionItems}
          />
        </EuiAccordion>
      ) : null}
    </>
  );
};

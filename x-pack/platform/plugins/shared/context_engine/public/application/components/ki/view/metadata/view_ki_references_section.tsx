/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonEmpty, EuiLink, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useCallback, useMemo, useState } from 'react';
import { useKibana } from '../../../../hooks/use_kibana';
import { useSelectedKi } from '../../../../hooks/use_selected_ki';
import { parseKiUri } from '../../../../../../common/ki_uri';
import type { KiReferenceView } from '../../../../../../common/http_api/knowledge_indicators';
import { KiFormattedDate } from '../../shared/ki_formatted_date';
import { KiStatusBadge } from '../../shared/ki_status_badge';
import type { KiReferenceGroup } from './view_ki_document_helpers';
import { ViewKiSidebarUriLabel } from './view_ki_uri_label';
import { getKiConversationHref, getKiUriHref, type KiGetUrlForApp } from './view_ki_uri_helpers';
import {
  ViewKiSidebarBreakableText,
  ViewKiSidebarDescriptionList,
  ViewKiSidebarSectionTitle,
} from './view_ki_sidebar_primitives';

interface ViewKiReferencesSectionProps {
  groups: KiReferenceGroup[];
}

const groupTitle = ({ relation }: KiReferenceGroup): string => {
  switch (relation) {
    case 'derived_from':
      return i18n.translate('xpack.contextEngine.viewKi.references.derivedFrom', {
        defaultMessage: 'Created from',
      });
    case 'relates_to':
      return i18n.translate('xpack.contextEngine.viewKi.references.relatesTo', {
        defaultMessage: 'Related',
      });
    case 'supersedes':
      return i18n.translate('xpack.contextEngine.viewKi.references.supersedes', {
        defaultMessage: 'Replaces',
      });
    case 'other':
      return i18n.translate('xpack.contextEngine.viewKi.references.other', {
        defaultMessage: 'Other',
      });
    default:
      return relation;
  }
};

type KiReferenceSelectHandler = (ki: { id: string; index: string }) => void;

interface KiReferenceItemContentProps {
  item: KiReferenceView;
  onSelectKi?: KiReferenceSelectHandler;
  conversationHref?: string;
  uriHref?: string;
}

const KiReferenceItemContent = ({
  item,
  onSelectKi,
  conversationHref,
  uriHref,
}: KiReferenceItemContentProps) => {
  const { uri } = item;

  if (item.kind === 'ki') {
    const { id, label, target } = item;
    const text = (
      <ViewKiSidebarBreakableText title={label ? uri : undefined}>
        {label || id}
      </ViewKiSidebarBreakableText>
    );
    if (!target) {
      return text;
    }
    const link = onSelectKi ? (
      <EuiLink
        onClick={() => onSelectKi({ id, index: target.index })}
        data-test-subj="contextViewKiReferenceLink"
      >
        {text}
      </EuiLink>
    ) : (
      text
    );
    if (target.status === 'active') {
      return link;
    }
    return (
      <>
        {link}{' '}
        <KiStatusBadge status={target.status} data-test-subj="contextViewKiReferenceStatus" />
      </>
    );
  }

  if (item.kind === 'conversation') {
    const { id, label } = item;
    const text = (
      <ViewKiSidebarBreakableText title={label ? uri : undefined}>
        {label || id}
      </ViewKiSidebarBreakableText>
    );
    if (conversationHref) {
      return (
        <EuiLink href={conversationHref} data-test-subj="contextViewKiReferenceLink">
          {text}
        </EuiLink>
      );
    }
    return text;
  }

  if (item.kind === 'session_turn') {
    return (
      <span className="eui-textBreakWord" data-test-subj="contextViewKiReferenceSessionTurn">
        <FormattedMessage
          id="xpack.contextEngine.viewKi.references.sessionTurn"
          defaultMessage="<turn>Conversation turn</turn> {date}"
          values={{
            turn: (chunks) => <span title={uri}>{chunks}</span>,
            date: <KiFormattedDate value={item.date} />,
          }}
        />
      </span>
    );
  }

  const { label } = item;
  if (label) {
    const text = <ViewKiSidebarBreakableText title={uri}>{label}</ViewKiSidebarBreakableText>;
    if (uriHref) {
      return (
        <EuiLink href={uriHref} data-test-subj="contextViewKiReferenceLink">
          {text}
        </EuiLink>
      );
    }
    return text;
  }

  if (parseKiUri(uri)) {
    return (
      <span title={uri} className="eui-textBreakWord">
        <ViewKiSidebarUriLabel uri={uri} />
      </span>
    );
  }

  return <ViewKiSidebarBreakableText>{uri}</ViewKiSidebarBreakableText>;
};

const COLLAPSED_ITEMS_COUNT = 3;

interface KiReferenceGroupItemsProps {
  group: KiReferenceGroup;
  onSelectKi?: KiReferenceSelectHandler;
  getUrlForApp: KiGetUrlForApp;
}

const KiReferenceGroupItems = ({ group, onSelectKi, getUrlForApp }: KiReferenceGroupItemsProps) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const { relation, items } = group;
  const collapsedHiddenCount = items.length - COLLAPSED_ITEMS_COUNT;
  const visibleItems = isExpanded ? items : items.slice(0, COLLAPSED_ITEMS_COUNT);

  return (
    <>
      {visibleItems.map((item, index) => (
        <React.Fragment key={`${relation}-${index}-${item.uri}`}>
          {index > 0 ? <EuiSpacer size="s" /> : null}
          <KiReferenceItemContent
            item={item}
            onSelectKi={onSelectKi}
            conversationHref={
              item.kind === 'conversation'
                ? getKiConversationHref(getUrlForApp, item.id)
                : undefined
            }
            uriHref={item.kind === 'other' ? getKiUriHref(getUrlForApp, item.uri) : undefined}
          />
        </React.Fragment>
      ))}
      {collapsedHiddenCount > 0 ? (
        <>
          <EuiSpacer size="xs" />
          <EuiButtonEmpty
            size="xs"
            flush="left"
            onClick={() => setIsExpanded((expanded) => !expanded)}
            data-test-subj="contextViewKiReferencesToggle"
          >
            {isExpanded
              ? i18n.translate('xpack.contextEngine.viewKi.references.showLess', {
                  defaultMessage: 'Show less',
                })
              : i18n.translate('xpack.contextEngine.viewKi.references.showMore', {
                  defaultMessage: 'Show {count} more',
                  values: { count: collapsedHiddenCount },
                })}
          </EuiButtonEmpty>
        </>
      ) : null}
    </>
  );
};

export const ViewKiReferencesSection = ({ groups }: ViewKiReferencesSectionProps) => {
  const { selectKi } = useSelectedKi();
  const {
    services: { application },
  } = useKibana();
  const { getUrlForApp } = application;

  const onSelectKi = useCallback<KiReferenceSelectHandler>((ki) => selectKi(ki), [selectKi]);

  const listItems = useMemo(
    () =>
      groups.map((group) => ({
        title: groupTitle(group),
        description: (
          <KiReferenceGroupItems
            group={group}
            onSelectKi={onSelectKi}
            getUrlForApp={getUrlForApp}
          />
        ),
      })),
    [groups, onSelectKi, getUrlForApp]
  );

  if (listItems.length === 0) {
    return null;
  }

  return (
    <section data-test-subj="contextViewKiReferencesSection">
      <ViewKiSidebarSectionTitle>
        <FormattedMessage
          id="xpack.contextEngine.viewKi.references.title"
          defaultMessage="References"
        />
      </ViewKiSidebarSectionTitle>
      <EuiSpacer size="s" />
      <ViewKiSidebarDescriptionList
        listItems={listItems}
        data-test-subj="contextViewKiReferencesList"
      />
    </section>
  );
};

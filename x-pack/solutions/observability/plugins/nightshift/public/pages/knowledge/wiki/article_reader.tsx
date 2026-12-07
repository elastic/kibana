/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBreadcrumbs,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiIcon,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import type { KnowledgeGraph, KnowledgeNode, KnowledgeNodeKind } from './knowledge_graph';
import { getKindLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';
import { KindLabel, StatusBadge, relatedOf } from './knowledge_list';

/** Related entries shown before "Show all": enough to see who and what, without a wall of links. */
const RELATED_PREVIEW = 12;

const WIKI = i18n.translate('xpack.nightshift.knowledge.reader.wiki', { defaultMessage: 'Wiki' });

/**
 * Every wiki entry opens in this flyout, over the map or list: where it sits, what it is, how sure
 * we are, what it relates to, and a way to ask Nightshift to change it. The entry's own view
 * (with its archive or ownership controls) goes in the body.
 */
export const ArticleFlyout = ({
  graph,
  node,
  previous,
  next,
  onClose,
  onOpenKind,
  onOpen,
  onAsk,
  children,
}: {
  graph: KnowledgeGraph;
  node: KnowledgeNode | undefined;
  previous?: KnowledgeNode;
  next?: KnowledgeNode;
  onClose: () => void;
  onOpenKind: (kind: KnowledgeNodeKind) => void;
  onOpen: (node: KnowledgeNode) => void;
  onAsk?: (node: KnowledgeNode) => void;
  children: React.ReactNode;
}) => {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const [showAllRelated, setShowAllRelated] = useState(false);
  const related = node ? relatedOf(graph, node) : [];
  const shownRelated = showAllRelated ? related : related.slice(0, RELATED_PREVIEW);
  const title = node?.label ?? WIKI;

  const step = (target: KnowledgeNode | undefined, direction: 'previous' | 'next') => {
    const label =
      direction === 'previous'
        ? i18n.translate('xpack.nightshift.knowledge.reader.previous', {
            defaultMessage: 'Previous: {title}',
            values: { title: target?.label ?? '' },
          })
        : i18n.translate('xpack.nightshift.knowledge.reader.next', {
            defaultMessage: 'Next: {title}',
            values: { title: target?.label ?? '' },
          });
    return (
      <EuiToolTip content={target ? label : undefined} disableScreenReaderOutput>
        <EuiButtonIcon
          iconType={direction === 'previous' ? 'sortLeft' : 'sortRight'}
          display="base"
          size="s"
          isDisabled={!target}
          aria-label={label}
          onClick={() => target && onOpen(target)}
          data-test-subj={`nightshiftKnowledgeReader-${direction}`}
        />
      </EuiToolTip>
    );
  };

  return (
    <EuiFlyout
      onClose={onClose}
      size="m"
      resizable
      ownFocus={false}
      session="inherit"
      hasAnimation={false}
      aria-label={title}
      data-test-subj="nightshiftKnowledgeReader"
      closeButtonProps={{ 'data-test-subj': 'nightshiftKnowledgeReaderClose' }}
    >
      <EuiFlyoutHeader hasBorder>
        <EuiFlexGroup
          gutterSize="s"
          alignItems="center"
          responsive={false}
          className={css`
            padding-inline-end: ${euiTheme.size.xl};
          `}
        >
          <EuiFlexItem
            className={css`
              min-width: 0;
            `}
          >
            <EuiBreadcrumbs
              truncate
              max={3}
              breadcrumbs={[
                { text: WIKI, onClick: onClose, 'data-test-subj': 'nightshiftKnowledgeBack' },
                ...(node
                  ? [
                      {
                        text: getKindLabel(node.kind),
                        onClick: () => onOpenKind(node.kind),
                        'data-test-subj': 'nightshiftKnowledgeReaderKind',
                      },
                      { text: node.label },
                    ]
                  : []),
              ]}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>{step(previous, 'previous')}</EuiFlexItem>
          <EuiFlexItem grow={false}>{step(next, 'next')}</EuiFlexItem>
        </EuiFlexGroup>
        {node ? (
          <>
            <EuiSpacer size="s" />
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
              <EuiFlexItem grow={false}>
                <KindLabel node={node} />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <StatusBadge node={node} />
              </EuiFlexItem>
              {node.updatedAt ? (
                <EuiFlexItem grow={false}>
                  <EuiText size="xs" color="subdued">
                    <FormattedRelative value={node.updatedAt} />
                  </EuiText>
                </EuiFlexItem>
              ) : null}
              <EuiFlexItem />
              {onAsk ? (
                <EuiFlexItem grow={false}>
                  <EuiButton
                    size="s"
                    fill
                    iconType="sparkles"
                    onClick={() => onAsk(node)}
                    data-test-subj="nightshiftKnowledgeArticleAsk"
                  >
                    {i18n.translate('xpack.nightshift.knowledge.articleAsk', {
                      defaultMessage: 'Ask Nightshift to update',
                    })}
                  </EuiButton>
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
          </>
        ) : null}
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {related.length > 0 ? (
          <div data-test-subj="nightshiftKnowledgeRelated">
            <EuiText size="xs" color="subdued">
              <h4
                className={css`
                  text-transform: uppercase;
                  letter-spacing: 0.04em;
                `}
              >
                {i18n.translate('xpack.nightshift.knowledge.reader.related', {
                  defaultMessage: 'Related',
                })}
              </h4>
            </EuiText>
            <EuiSpacer size="xs" />
            <div
              className={css`
                display: flex;
                flex-wrap: wrap;
                gap: ${euiTheme.size.xs} ${euiTheme.size.m};
              `}
            >
              {shownRelated.map((neighbour) => (
                <span
                  key={neighbour.id}
                  className={css`
                    display: inline-flex;
                    align-items: center;
                    gap: ${euiTheme.size.xs};
                    max-inline-size: 100%;
                  `}
                >
                  <EuiIcon
                    type={KIND_ICONS[neighbour.kind]}
                    color={colors[neighbour.kind]}
                    size="s"
                    aria-hidden
                  />
                  <EuiLink
                    onClick={() => onOpen(neighbour)}
                    data-test-subj={`nightshiftKnowledgeRelated-${neighbour.id}`}
                  >
                    {neighbour.label}
                  </EuiLink>
                </span>
              ))}
              {related.length > RELATED_PREVIEW ? (
                <EuiButtonEmpty size="xs" flush="left" onClick={() => setShowAllRelated((v) => !v)}>
                  {showAllRelated
                    ? i18n.translate('xpack.nightshift.knowledge.reader.relatedFewer', {
                        defaultMessage: 'Show fewer',
                      })
                    : i18n.translate('xpack.nightshift.knowledge.reader.relatedAll', {
                        defaultMessage: 'Show all {count}',
                        values: { count: related.length },
                      })}
                </EuiButtonEmpty>
              ) : null}
            </div>
            <EuiSpacer size="l" />
          </div>
        ) : null}
        {children}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { KnowledgeNodeKind } from './knowledge_graph';
import { getKindLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';

export const MAP_KEY_STORAGE = 'nightshift.wiki.mapKey';

/** The person's own choice, if they made one; otherwise the key follows the map's width. */
export const readKeyOpen = (): boolean | undefined => {
  try {
    const stored = window.localStorage.getItem(MAP_KEY_STORAGE);
    return stored === 'open' ? true : stored === 'closed' ? false : undefined;
  } catch {
    return undefined;
  }
};

const writeKeyOpen = (open: boolean) => {
  try {
    window.localStorage.setItem(MAP_KEY_STORAGE, open ? 'open' : 'closed');
  } catch {
    // Not remembered; the key still works.
  }
};

/**
 * What the map's styles mean, as the map draws them: fill and dashes say how sure we are, size says
 * how much a team holds or how many investigations a service has, dashed lines are links nobody
 * has confirmed, and a shaded circle is one group (a dashed ring is the entries with no value).
 */
export const MapKey = ({
  types,
  activeTypes,
  onToggleType,
  groupingLabel,
  narrow = false,
}: {
  /** On a narrow map the key starts folded, unless the person opened it before. */
  narrow?: boolean;
  /** The types present in the map as it is drawn now, with how many of each. */
  types: Array<{ kind: KnowledgeNodeKind; count: number }>;
  activeTypes: string[];
  onToggleType: (kind: KnowledgeNodeKind) => void;
  /** What the clusters are, e.g. "teams"; absent when the map is not grouped. */
  groupingLabel?: string;
}) => {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const [choice, setChoice] = useState(readKeyOpen);
  const open = choice ?? !narrow;
  const toggle = () => {
    writeKeyOpen(!open);
    setChoice(!open);
  };
  return (
    <EuiPanel
      paddingSize="s"
      hasShadow
      data-test-subj="nightshiftKnowledgeMapKey"
      className={css`
        position: absolute;
        right: ${euiTheme.size.s};
        top: ${euiTheme.size.s};
        inline-size: ${open ? '220px' : 'auto'};
        max-block-size: 45%;
        overflow-y: auto;
      `}
    >
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
        <EuiFlexItem>
          <EuiText size="xs">
            <strong>
              {i18n.translate('xpack.nightshift.knowledge.map.key.title', {
                defaultMessage: 'Key',
              })}
            </strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonIcon
            iconType={open ? 'chevronSingleUp' : 'chevronSingleDown'}
            size="xs"
            color="text"
            aria-expanded={open}
            aria-label={
              open
                ? i18n.translate('xpack.nightshift.knowledge.map.key.hide', {
                    defaultMessage: 'Hide the key',
                  })
                : i18n.translate('xpack.nightshift.knowledge.map.key.show', {
                    defaultMessage: 'Show the key',
                  })
            }
            onClick={toggle}
            data-test-subj="nightshiftKnowledgeMapKeyToggle"
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      {open ? (
        <>
          {types.map(({ kind, count }) => {
            const active = activeTypes.includes(kind);
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={active}
                onClick={() => onToggleType(kind)}
                data-test-subj={`nightshiftKnowledgeMapKeyType-${kind}`}
                className={css`
                  display: flex;
                  align-items: center;
                  gap: ${euiTheme.size.s};
                  inline-size: 100%;
                  padding: 2px 4px;
                  text-align: start;
                  border-radius: ${euiTheme.border.radius.small};
                  background: ${
                    active ? euiTheme.colors.backgroundBaseInteractiveSelect : 'transparent'
                  };
                  &:hover {
                    background: ${euiTheme.colors.backgroundBaseInteractiveHover};
                  }
                `}
              >
                <EuiIcon type={KIND_ICONS[kind]} color={colors[kind]} aria-hidden />
                <EuiText
                  size="xs"
                  className={css`
                    flex: 1;
                  `}
                >
                  {getKindLabel(kind)}
                </EuiText>
                <EuiText size="xs" color="subdued">
                  {count}
                </EuiText>
              </button>
            );
          })}
          <EuiText
            size="xs"
            color="subdued"
            className={css`
              margin-block-start: ${euiTheme.size.s};
            `}
            data-test-subj="nightshiftKnowledgeMapKeyStyle"
          >
            <p>
              {i18n.translate('xpack.nightshift.knowledge.map.key.confidence', {
                defaultMessage:
                  'Solid fill = high confidence · faded = medium · faded with a dashed outline = low.',
              })}
            </p>
            <p>
              {i18n.translate('xpack.nightshift.knowledge.map.key.size', {
                defaultMessage:
                  'Larger node = a team that holds more entries, or a service more investigations concern.',
              })}
            </p>
            <p>
              {i18n.translate('xpack.nightshift.knowledge.map.key.lines', {
                defaultMessage: 'Solid line = a confirmed link · dashed line = not confirmed yet.',
              })}
            </p>
            {groupingLabel ? (
              <p data-test-subj="nightshiftKnowledgeMapKeyGrouping">
                {i18n.translate('xpack.nightshift.knowledge.map.key.clusters', {
                  defaultMessage:
                    'Clusters = {grouping}. A shaded circle is one group, labelled with its entries; a dashed ring holds the entries with no value. An entry in several groups sits in the largest, with faint links to the others.',
                  values: { grouping: groupingLabel },
                })}
              </p>
            ) : (
              <p>
                {i18n.translate('xpack.nightshift.knowledge.map.key.noClusters', {
                  defaultMessage: 'Not grouped: only the links between entries are drawn.',
                })}
              </p>
            )}
          </EuiText>
        </>
      ) : null}
    </EuiPanel>
  );
};

/** The investigations an entry was found in, as the map draws no node for an investigation. */
export const FoundInOverlay = ({
  titles,
  narrow = false,
}: {
  titles: string[];
  narrow?: boolean;
}) => {
  const [choice, setChoice] = useState<boolean>();
  const open = choice ?? !narrow;
  return (
    <EuiPanel
      paddingSize="s"
      hasShadow
      data-test-subj="nightshiftKnowledgeMapFoundIn"
      className={css`
        inline-size: ${open ? '220px' : 'auto'};
        max-block-size: 45vh;
        overflow-y: auto;
      `}
    >
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
        <EuiFlexItem>
          <EuiText size="xs">
            <strong>
              {i18n.translate('xpack.nightshift.knowledge.map.foundInCount', {
                defaultMessage: 'Found in ({count})',
                values: { count: titles.length },
              })}
            </strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonIcon
            iconType={open ? 'chevronSingleUp' : 'chevronSingleDown'}
            size="xs"
            color="text"
            aria-expanded={open}
            aria-label={i18n.translate('xpack.nightshift.knowledge.map.foundInToggle', {
              defaultMessage: 'Show or hide the investigations',
            })}
            onClick={() => setChoice(!open)}
            data-test-subj="nightshiftKnowledgeMapFoundInToggle"
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      {open ? (
        <EuiText size="xs" data-test-subj="nightshiftKnowledgeMapFoundInList">
          {titles.map((title, index) => (
            <div
              key={`${title}-${index}`}
              title={title}
              className={css`
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
              `}
            >
              {title}
            </div>
          ))}
        </EuiText>
      ) : null}
    </EuiPanel>
  );
};

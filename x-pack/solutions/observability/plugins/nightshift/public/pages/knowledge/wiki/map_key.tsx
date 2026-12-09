/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiButtonIcon, EuiFlexGroup, EuiFlexItem, EuiPanel, EuiText } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';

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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React, { useEffect, useRef, useState } from 'react';
import { i18n } from '@kbn/i18n';
import { EuiButtonIcon, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';

export function QueryColumn({
  queryString,
  containerWidth,
  isOnReducedSpaceLayout,
}: {
  containerWidth: number;
  queryString: string;
  isOnReducedSpaceLayout: boolean;
}) {
  const { euiTheme } = useEuiTheme();
  const containerRef = useRef<HTMLElement>(null);

  const [isExpandable, setIsExpandable] = useState(false);
  const [isRowExpanded, setIsRowExpanded] = useState(false);

  // Rows with an expand button start their text after it. Without one, a wide layout indents the
  // text by the same amount so that the queries line up; a narrow one keeps the space.
  const queryIndent = isExpandable
    ? euiTheme.size.s
    : isOnReducedSpaceLayout
      ? 0
      : euiTheme.size.xl;

  useEffect(() => {
    if (containerRef.current) {
      const textIsOverlapping = containerRef.current.offsetWidth < containerRef.current.scrollWidth;
      setIsExpandable(textIsOverlapping || isRowExpanded);
    }
  }, [containerWidth, isRowExpanded, queryString]);

  return (
    <>
      {isExpandable && (
        <EuiToolTip
          content={
            isRowExpanded
              ? i18n.translate('esqlEditor.query.collapseLabel', {
                  defaultMessage: 'Collapse',
                })
              : i18n.translate('esqlEditor.query.expandLabel', {
                  defaultMessage: 'Expand',
                })
          }
          disableScreenReaderOutput
        >
          <EuiButtonIcon
            onClick={() => {
              setIsRowExpanded(!isRowExpanded);
            }}
            data-test-subj="ESQLEditor-queryList-queryString-expanded"
            aria-label={
              isRowExpanded
                ? i18n.translate('esqlEditor.query.collapseLabel', {
                    defaultMessage: 'Collapse',
                  })
                : i18n.translate('esqlEditor.query.expandLabel', {
                    defaultMessage: 'Expand',
                  })
            }
            iconType={isRowExpanded ? 'chevronSingleDown' : 'chevronSingleRight'}
            size="xs"
            color="text"
            css={css`
              flex-shrink: 0;
            `}
          />
        </EuiToolTip>
      )}
      <span
        css={css`
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: ${isRowExpanded ? 'pre-wrap' : 'nowrap'};
          padding-left: ${queryIndent};
          color: ${isOnReducedSpaceLayout ? euiTheme.colors.subduedText : euiTheme.colors.text};
          font-size: ${isOnReducedSpaceLayout ? euiTheme.size.m : 'inherit'};
          font-family: ${euiTheme.font.familyCode};
          line-height: 1.5;
        `}
        ref={containerRef}
      >
        {queryString}
      </span>
    </>
  );
}

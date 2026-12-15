/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { css } from '@emotion/react';

import type { UseEuiTheme } from '@elastic/eui';
import { EuiButtonIcon, EuiCodeBlock, EuiCopy, EuiTitle, EuiToolTip } from '@elastic/eui';
import { esql } from '@elastic/esql';
import { i18n } from '@kbn/i18n';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';

export const QueryHeading: React.FunctionComponent<{ id?: string; children: React.ReactNode }> = ({
  id,
  children,
}) => (
  <EuiTitle size="xxs">
    {/* A span, not an h*: the modal body is an EuiText, which restyles h1-h6. */}
    <span id={id}>{children}</span>
  </EuiTitle>
);

/** Long queries scroll inside the card so the modal keeps both options and its buttons in view. */
const QUERY_MAX_HEIGHT = 160;

const queryBlockStyles = {
  root: css({ position: 'relative' }),
  // The scroll area clips the code block, so it carries the rounded corners itself.
  scrollArea: ({ euiTheme }: UseEuiTheme) =>
    css({
      maxHeight: QUERY_MAX_HEIGHT,
      overflow: 'auto',
      // Avoids the elastic bounce that would open a blank gap above the query when scrolling
      // past its top.
      overscrollBehavior: 'none',
      borderRadius: euiTheme.border.radius.medium,
      // The modal body is an `EuiText`, which adds a bottom margin to every `<pre>`. Inside the
      // scroll area that margin shows up as blank space after the last line. EuiCodeBlock has no
      // prop to turn it off, so it is reset here, scoped to this scroll area.
      '& pre': { marginBlockEnd: 0 },
    }),
  // Offset from the right so the button clears the scrollbar of the query area.
  copyButton: ({ euiTheme }: UseEuiTheme) =>
    css({ position: 'absolute', top: euiTheme.size.xs, right: euiTheme.size.base }),
};

const copyLabel = i18n.translate('xpack.lens.config.queryBlockCopyAriaLabel', {
  defaultMessage: 'Copy query to clipboard',
});

const queryAriaLabel = i18n.translate('xpack.lens.config.queryBlockAriaLabel', {
  defaultMessage: 'ES|QL query',
});

/**
 * Read-only query that scrolls when it is long. The copy button sits outside the scrolling
 * area so it stays in the corner while the query scrolls underneath.
 */
export const QueryBlock: React.FunctionComponent<{ query: string }> = ({ query }) => {
  const styles = useMemoCss(queryBlockStyles);
  const printedQuery = esql(query).print('wrapping');

  return (
    <div css={styles.root}>
      <div css={styles.scrollArea} tabIndex={0} role="region" aria-label={queryAriaLabel}>
        <EuiCodeBlock language="esql" paddingSize="s">
          {printedQuery}
        </EuiCodeBlock>
      </div>
      <div css={styles.copyButton}>
        <EuiCopy textToCopy={printedQuery}>
          {(copy) => (
            <EuiToolTip content={copyLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="copy"
                color="text"
                size="xs"
                onClick={copy}
                aria-label={copyLabel}
                data-test-subj="lnsEsqlQueryCopyButton"
              />
            </EuiToolTip>
          )}
        </EuiCopy>
      </div>
    </div>
  );
};

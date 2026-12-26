/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiToolTip } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';

const MAX_VISIBLE_NAMES = 2;

const styles = {
  moreNames: css({ textDecoration: 'underline dotted' }),
};

/** Lists the first names and hides the rest behind an "N more" tooltip */
export const DataSourceNames = ({ names }: { readonly names: readonly string[] }) => {
  if (names.length <= MAX_VISIBLE_NAMES) return <>{names.join(', ')}</>;

  const hiddenNames = names.slice(MAX_VISIBLE_NAMES);
  return (
    <FormattedMessage
      id="presentationPanelMessage.dataSourceNotFound.namesWithMore"
      defaultMessage="{names}, and {more}"
      description="Shortened list of missing data sources or fields, for example 'logs-a, logs-b, and 3 more'."
      values={{
        names: names.slice(0, MAX_VISIBLE_NAMES).join(', '),
        more: (
          <EuiToolTip content={hiddenNames.join(', ')}>
            <span tabIndex={0} css={styles.moreNames}>
              <FormattedMessage
                id="presentationPanelMessage.dataSourceNotFound.moreNames"
                defaultMessage="{count} more"
                values={{ count: hiddenNames.length }}
              />
            </span>
          </EuiToolTip>
        ),
      }}
    />
  );
};

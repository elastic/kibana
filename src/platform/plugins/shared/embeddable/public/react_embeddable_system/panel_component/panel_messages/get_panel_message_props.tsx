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
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { PanelMessageProps } from '@kbn/presentation-panel-message';
import { EsqlUnknownIndexError } from '@kbn/search-errors';

const MAX_VISIBLE_NAMES = 2;

const styles = {
  moreNames: css({ textDecoration: 'underline dotted' }),
};

/** Lists the first names and hides the rest behind an "N more" tooltip. */
const DataSourceNames = ({ names }: { readonly names: readonly string[] }) => {
  if (names.length <= MAX_VISIBLE_NAMES) return <>{names.join(', ')}</>;

  const hiddenNames = names.slice(MAX_VISIBLE_NAMES);
  return (
    <FormattedMessage
      id="embeddableApi.panelMessage.dataSourceNotFound.namesWithMore"
      defaultMessage="{names}, and {more}"
      description="Shortened list of missing data sources, for example 'logs-a, logs-b, and 3 more'."
      values={{
        names: names.slice(0, MAX_VISIBLE_NAMES).join(', '),
        more: (
          <EuiToolTip content={hiddenNames.join(', ')}>
            <span tabIndex={0} css={styles.moreNames}>
              <FormattedMessage
                id="embeddableApi.panelMessage.dataSourceNotFound.moreNames"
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

/** Returns the shared panel message for a panel error, or undefined when the error has none yet. */
export const getPanelMessageProps = (error: Error): PanelMessageProps | undefined => {
  if (!(error instanceof EsqlUnknownIndexError)) return undefined;

  const { indexNames: names } = error;
  return {
    severity: 'warning',
    title: i18n.translate('embeddableApi.panelMessage.dataSourceNotFound.title', {
      defaultMessage: 'Data not found',
    }),
    body: (
      <FormattedMessage
        id="embeddableApi.panelMessage.dataSourceNotFound.body"
        defaultMessage="{count, plural, one {This panel expects data from the {names} data source. Check that this data source looks correct, or wait for it to receive data, then try again.} other {This panel expects data from the {names} data sources. Check that these data sources look correct, or wait for them to receive data, then try again.}}"
        values={{ count: names.length, names: <DataSourceNames names={names} /> }}
      />
    ),
    onViewDetails: error.openInInspector,
    'data-test-subj': 'dataSourceNotFoundMessage',
  };
};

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
import { MissingDataSourceError } from '../errors/missing_data_source_error';
import { openStackTraceModal } from '../utils/open_stack_trace_modal';
import type { PanelMessageAction, PanelMessageProps } from '../types';
import type { PanelMessageContext, PanelMessageMapper } from './types';

const MAX_VISIBLE_NAMES = 2;

const DATA_VIEWS_MANAGEMENT_PATH = '/kibana/dataViews';

/** Links to data views management, or is undefined when the user cannot manage data views. */
const getManageDataViewsAction = ({
  application,
}: PanelMessageContext): PanelMessageAction | undefined => {
  if (!application?.capabilities.management?.kibana?.indexPatterns) return undefined;

  return {
    label: i18n.translate('presentationPanelMessage.missingDataSource.manageDataViews', {
      defaultMessage: 'Manage data views',
    }),
    href: application.getUrlForApp('management', { path: DATA_VIEWS_MANAGEMENT_PATH }),
    onClick: () => application.navigateToApp('management', { path: DATA_VIEWS_MANAGEMENT_PATH }),
    'data-test-subj': 'dataSourceNotFoundManageDataViews',
  };
};

export const mapMissingDataSource: PanelMessageMapper = (
  error: Error,
  context: PanelMessageContext = {}
): PanelMessageProps | undefined => {
  if (!(error instanceof MissingDataSourceError)) return undefined;

  const { names, kind } = error;
  const count = names.length;
  return {
    severity: 'warning',
    title: i18n.translate('presentationPanelMessage.missingDataSource.title', {
      defaultMessage: 'Data not found',
    }),
    body: (
      <FormattedMessage
        id="presentationPanelMessage.missingDataSource.body"
        defaultMessage="This panel expects data from {count, plural, one {a source} other {sources}} ({count, plural, one {id} other {ids}}: {names}) that could not be found. Check that {count, plural, one {this data source looks} other {these data sources look}} correct, then try again."
        values={{ count, names: <DataSourceNames names={names} /> }}
      />
    ),
    // Index names are not managed there, so only missing data views get the action.
    primaryAction: kind === 'dataView' ? getManageDataViewsAction(context) : undefined,
    onViewDetails: () => openStackTraceModal(error),
    'data-test-subj': 'dataSourceNotFoundMessage',
  };
};

/** Lists the first names and hides the rest behind an "N more" tooltip */
const DataSourceNames = ({ names }: { readonly names: readonly string[] }) => {
  if (names.length <= MAX_VISIBLE_NAMES) return <>{names.join(', ')}</>;

  const hiddenNames = names.slice(MAX_VISIBLE_NAMES);
  return (
    <FormattedMessage
      id="presentationPanelMessage.missingDataSource.namesWithMore"
      defaultMessage="{names}, and {more}"
      description="Shortened list of missing data sources, for example 'logs-a, logs-b, and 3 more'."
      values={{
        names: names.slice(0, MAX_VISIBLE_NAMES).join(', '),
        more: (
          <EuiToolTip content={hiddenNames.join(', ')}>
            <span tabIndex={0} css={styles.moreNames} data-test-subj="dataSourceNotFoundMoreNames">
              <FormattedMessage
                id="presentationPanelMessage.missingDataSource.moreNames"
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

const styles = {
  moreNames: css({ textDecoration: 'underline dotted' }),
};

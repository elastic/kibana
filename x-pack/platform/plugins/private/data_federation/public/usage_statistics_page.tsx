/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React from 'react';
import { useHistory } from 'react-router-dom';
import { EuiSpacer } from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';

import { DATASETS_PATH } from './app_paths';

export const UsageStatisticsPage: FunctionComponent = () => {
  const history = useHistory();

  return (
    <>
      <AppHeader
        title={i18n.translate('xpack.dataFederation.usageStatistics.pageTitle', {
          defaultMessage: 'Usage statistics',
        })}
        back={{
          label: i18n.translate('xpack.dataFederation.usageStatistics.backLabel', {
            defaultMessage: 'ES|QL Data Federation',
          }),
          href: DATASETS_PATH,
          onClick: (e) => {
            e.preventDefault();
            history.push(DATASETS_PATH);
          },
        }}
        spacing="bleed"
      />
      <EuiSpacer size="l" />
    </>
  );
};

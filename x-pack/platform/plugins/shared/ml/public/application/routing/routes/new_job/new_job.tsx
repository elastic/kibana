/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React from 'react';
import { Redirect } from 'react-router-dom';
import { ML_PAGES } from '@kbn/ml-common-types/locator_ml_pages';

import type { MlRoute } from '../../router';
import { createPath, PageLoader } from '../../router';
import { useRouteResolver } from '../../use_resolver';
import { basicResolvers } from '../../resolvers';
import { getCreateJobPage } from '../../../jobs/jobs_list/create_job_page';

export const newJobRouteFactory = (): MlRoute => ({
  path: createPath(ML_PAGES.ANOMALY_DETECTION_CREATE_JOB),
  render: () => <Page />,
  // no breadcrumbs since it's just a redirect
  breadcrumbs: [],
});

const Page: FC = () => {
  // the ML server info says whether ES|QL datafeeds are supported, which decides the create job page
  const { context } = useRouteResolver('full', ['canCreateJob'], basicResolvers());

  return (
    <PageLoader context={context}>
      <Redirect to={createPath(getCreateJobPage())} />
    </PageLoader>
  );
};

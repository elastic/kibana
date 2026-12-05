/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect } from 'react';
import { Redirect } from 'react-router-dom';
import { i18n } from '@kbn/i18n';
import { Route, Routes } from '@kbn/shared-ux-router';
import { HOME_PATHS } from '../common/constants';
import { useHomeAppHref } from './hooks/use_home_app_href';
import { WIZARDS } from './wizards/registry';
import { IntegratedHomePage } from './integrated_home_page';
import type { ElasticsearchHomeAppProps } from './types';

const HOME_BREADCRUMB_TEXT = i18n.translate('xpack.elasticsearchHome.breadcrumbs.home', {
  defaultMessage: 'Home',
});

type HomeRoutesProps = Pick<ElasticsearchHomeAppProps, 'setBreadcrumbs'>;

interface RouteBreadcrumbsProps extends HomeRoutesProps {
  wizardTitle?: string;
}

const RouteBreadcrumbs = ({ setBreadcrumbs, wizardTitle }: RouteBreadcrumbsProps) => {
  const getAppHref = useHomeAppHref();

  useEffect(() => {
    if (!setBreadcrumbs) {
      return;
    }
    if (!wizardTitle) {
      setBreadcrumbs([{ text: HOME_BREADCRUMB_TEXT }]);
      return;
    }
    setBreadcrumbs([
      { text: HOME_BREADCRUMB_TEXT, href: getAppHref(HOME_PATHS.home) },
      { text: wizardTitle },
    ]);
  }, [setBreadcrumbs, wizardTitle, getAppHref]);

  return null;
};

export const HomeRoutes = ({ setBreadcrumbs }: HomeRoutesProps) => (
  <Routes>
    <Route exact path={HOME_PATHS.home}>
      <RouteBreadcrumbs setBreadcrumbs={setBreadcrumbs} />
      <IntegratedHomePage />
    </Route>
    {WIZARDS.map(({ card: { path, title }, Wizard }) => (
      <Route key={path} exact path={path}>
        <RouteBreadcrumbs setBreadcrumbs={setBreadcrumbs} wizardTitle={title} />
        <Wizard />
      </Route>
    ))}
    <Route render={() => <Redirect to={HOME_PATHS.home} />} />
  </Routes>
);

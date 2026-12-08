/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPageTemplate } from '@elastic/eui';
import { Route, Routes } from '@kbn/shared-ux-router';
import React from 'react';
import { NightshiftAppHeader } from '../../components/app_header';
import { usePageSectionPaddingSize } from '../../hooks/use_is_mobile';
import { ServicesList } from './services_list';
import { TeamPage } from './team_page';
import { TeamsList } from './teams_list';

/** Teams (`/teams`, `/teams/:id`) and Services (`/services`, flyout `?service=<id>`). */
export function OwnershipPage({ page }: { page: 'teams' | 'services' }): React.ReactElement {
  const paddingSize = usePageSectionPaddingSize();
  return (
    <>
      <NightshiftAppHeader page={page} />
      <EuiPageTemplate.Section
        component="div"
        color="transparent"
        restrictWidth={false}
        paddingSize={paddingSize}
      >
        {page === 'teams' ? (
          <Routes>
            <Route path="/teams/:id" component={TeamPage} />
            <Route path="/teams" component={TeamsList} />
          </Routes>
        ) : (
          <ServicesList />
        )}
      </EuiPageTemplate.Section>
    </>
  );
}

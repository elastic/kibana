/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiLink } from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import React from 'react';
import { useKibana } from '../../hooks/use_kibana';
import { useInAppClick } from './service_link';

/** The URL of a team's entry in the wiki. Works for teams that have no wiki page. */
export const useTeamUrl = (): ((slug: string) => string) => {
  const { application } = useKibana().services;
  return (slug) =>
    application.getUrlForApp(NIGHTSHIFT_APP_ID, {
      path: `/knowledge/wiki?team=${encodeURIComponent(slug)}`,
    });
};

/** A team name wherever it is shown; it always links to the team's wiki entry. */
export const TeamLink = ({ slug, name }: { slug: string; name?: string }) => {
  const teamUrl = useTeamUrl();
  const inAppClick = useInAppClick();
  return (
    <EuiLink
      href={teamUrl(slug)}
      data-test-subj={`nightshiftTeamLink-${slug}`}
      onClick={inAppClick(teamUrl(slug))}
    >
      {name ?? slug}
    </EuiLink>
  );
};

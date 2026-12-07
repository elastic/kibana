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

/** The URL of a service's entry in the wiki. Works for services that have no wiki page yet. */
export const useServiceUrl = (): ((service: string) => string) => {
  const { application } = useKibana().services;
  return (service) =>
    application.getUrlForApp(NIGHTSHIFT_APP_ID, {
      path: `/knowledge/wiki?service=${encodeURIComponent(service)}`,
    });
};

/** Follows a wiki link inside the app, leaving modified clicks (new tab, etc.) to the browser. */
export const useInAppClick = () => {
  const { application } = useKibana().services;
  return (href: string) => (event: React.MouseEvent) => {
    event.stopPropagation();
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    application.navigateToUrl(href);
  };
};

/**
 * A service name wherever it is shown. It always links to the service's wiki entry, so ownership
 * and the service's investigations are one click from anywhere.
 */
export const ServiceLink = ({
  service,
  size = 's',
}: {
  service: string;
  size?: 'xs' | 's' | 'm';
}) => {
  const serviceUrl = useServiceUrl();
  const inAppClick = useInAppClick();
  return (
    <EuiLink
      href={serviceUrl(service)}
      data-test-subj={`nightshiftServiceLink-${service}`}
      css={{ fontSize: size === 'xs' ? '12px' : undefined }}
      onClick={inAppClick(serviceUrl(service))}
    >
      {service}
    </EuiLink>
  );
};

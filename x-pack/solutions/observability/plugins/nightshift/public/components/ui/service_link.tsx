/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiLink, EuiToolTip } from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import React from 'react';
import { servicePath } from '../../common/ownership_urls';
import { useKibana } from '../../hooks/use_kibana';

/** The URL of a service's flyout, over the Services list. */
export const useServiceUrl = (): ((service: string) => string) => {
  const { application } = useKibana().services;
  return (service) => application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: servicePath(service) });
};

/** Follows a link inside the app, leaving modified clicks (new tab, etc.) to the browser. */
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
 * A service name wherever it is shown. It always opens the service's flyout, so its owner and
 * what to confirm are one click from anywhere.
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

const MAX_SHOWN_SERVICES = 3;

/**
 * Services on one line: comma-separated links cut off with an ellipsis, then "+N" with the rest
 * in a tooltip. The full list is the title.
 */
export const ServicesCell = ({ services }: { services: string[] }) => {
  const shown = services.slice(0, MAX_SHOWN_SERVICES);
  const rest = services.slice(MAX_SHOWN_SERVICES);
  return (
    <EuiFlexGroup
      gutterSize="xs"
      wrap={false}
      responsive={false}
      alignItems="center"
      data-test-subj="nightshiftInvestigationsPageServices"
      css={{ flexWrap: 'nowrap', overflow: 'hidden', minWidth: 0, maxWidth: '100%' }}
    >
      <EuiFlexItem grow={false} css={{ minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
        <span
          title={services.join(', ')}
          data-test-subj="nightshiftServicesCellList"
          css={{
            display: 'block',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            textOverflow: 'ellipsis',
            fontSize: '12px',
          }}
        >
          {shown.map((service, index) => (
            <React.Fragment key={service}>
              {index > 0 ? ', ' : null}
              <ServiceLink service={service} size="xs" />
            </React.Fragment>
          ))}
        </span>
      </EuiFlexItem>
      {rest.length > 0 ? (
        <EuiFlexItem grow={false} css={{ flexShrink: 0 }}>
          <EuiToolTip
            content={
              <ul data-test-subj="nightshiftServicesCellRest">
                {rest.map((service) => (
                  <li key={service}>{service}</li>
                ))}
              </ul>
            }
          >
            <EuiBadge
              color="hollow"
              tabIndex={0}
              data-test-subj="nightshiftServicesCellMore"
              css={{ borderColor: 'transparent', background: 'transparent' }}
            >
              +{rest.length}
            </EuiBadge>
          </EuiToolTip>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};

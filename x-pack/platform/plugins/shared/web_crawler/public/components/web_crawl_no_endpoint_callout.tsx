/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';

export const WebCrawlNoEndpointCallout = () => (
  <KbnWarningCallout
    size="s"
    title={i18n.translate('xpack.webCrawler.noEndpoint.calloutTitle', {
      defaultMessage: 'No inference endpoint can read web pages yet',
    })}
    data-test-subj="webCrawlNoEndpoint"
  >
    {i18n.translate('xpack.webCrawler.noEndpoint.calloutDescription', {
      defaultMessage:
        'A crawl fetches pages through a document_extraction inference endpoint, and none is available. Connect the Elastic Inference Service or add a document_extraction endpoint, then come back to start a crawl.',
    })}
  </KbnWarningCallout>
);

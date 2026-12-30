/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { WebCrawlerSetupGuide } from '@kbn/search-shared-ui';
import { useAssetBasePath } from '../../hooks/use_asset_base_path';

export const SelfManagedWebCrawlersEmptyPrompt = () => {
  const assetBasePath = useAssetBasePath();
  const githubIcon = assetBasePath + '/github_white.svg';

  return (
    <WebCrawlerSetupGuide
      title={i18n.translate('xpack.serverlessSearch.webCrawlersEmpty.title', {
        defaultMessage: 'Set up a web crawler',
      })}
      description={i18n.translate('xpack.serverlessSearch.webCrawlersEmpty.description', {
        defaultMessage:
          "To set up and deploy a web crawler you'll be working between data source, your terminal, and the Kibana UI. The high level process looks like this:",
      })}
      sourceLabel={i18n.translate('xpack.serverlessSearch.webCrawlersEmpty.sourceLabel', {
        defaultMessage: 'source',
      })}
      dockerLabel={i18n.translate('xpack.serverlessSearch.webCrawlersEmpty.dockerLabel', {
        defaultMessage: 'Docker',
      })}
      configureDomainsDescription={i18n.translate(
        'xpack.serverlessSearch.webCrawlersEmpty.guideOneDescription',
        { defaultMessage: 'Set one or more domain URLs you want to crawl' }
      )}
      connectDescription={i18n.translate(
        'xpack.serverlessSearch.webCrawlersEmpty.guideThreeDescription',
        {
          defaultMessage: 'Configure your web crawler and connect it to Elasticsearch',
        }
      )}
      buttonLabel={i18n.translate('xpack.serverlessSearch.webCrawlersEmpty.selfManagedButton', {
        defaultMessage: 'Self-managed web crawler',
      })}
      githubIcon={githubIcon}
      testSubjectPrefix="serverlessSearchEmptyConnectorsPrompt"
      formatDeployDescription={({ source, docker }) => (
        <FormattedMessage
          id="xpack.serverlessSearch.webCrawlersEmpty.guideTwoDescription"
          defaultMessage="Deploy web crawler code on your own infrastructure by running from {source}, or using {docker}"
          values={{ source, docker }}
        />
      )}
    />
  );
};

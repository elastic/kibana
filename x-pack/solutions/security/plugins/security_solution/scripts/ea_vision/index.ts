/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { run } from '@kbn/dev-cli-runner';
import { createEsClient, createKbnClient } from '../endpoint/common/stack_services';
import { loadEaVisionData } from './load';

export const cli = () => {
  run(
    async ({ flags, log }) => {
      const credentials = {
        username: flags.username as string,
        password: flags.password as string,
      };
      const kbnClient = createKbnClient({ log, url: flags.kibanaUrl as string, ...credentials });
      const esClient = createEsClient({
        log,
        url: flags.elasticsearchUrl as string,
        ...credentials,
      });
      log.info(`Loading the EA vision prototype data into ${kbnClient.resolveUrl('')}`);
      await loadEaVisionData({ kbnClient, esClient, log, spaceId: flags.spaceId as string });
    },
    {
      description: 'Loads the EA vision prototype corpus (entities, alerts, risk history)',
      flags: {
        string: ['kibanaUrl', 'elasticsearchUrl', 'username', 'password', 'spaceId'],
        default: {
          kibanaUrl: 'http://127.0.0.1:5601/kbn',
          elasticsearchUrl: 'http://127.0.0.1:9200',
          username: 'elastic',
          password: 'changeme',
          spaceId: 'default',
        },
        allowUnexpected: false,
        help: `
        --username          User for Elasticsearch and Kibana (default: elastic)
        --password          Password (default: changeme)
        --kibanaUrl         Kibana URL, with its base path (default: http://127.0.0.1:5601/kbn)
        --elasticsearchUrl  Elasticsearch URL (default: http://127.0.0.1:9200)
        --spaceId           Kibana space to load into (default: default)
      `,
      },
    }
  );
};

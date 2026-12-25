/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FtrConfigProviderContext } from '@kbn/test';
import { getPreconfiguredConnectorConfig } from '@kbn/gen-ai-functional-testing';
import { services } from './ftr_provider_context';

// EIS QA environment URL for Cloud Connected Mode; used by the LLM failure judge.
const EIS_QA_URL = 'https://inference.eu-west-1.aws.svc.qa.elastic.cloud';

// eslint-disable-next-line import/no-default-export
export default async function ({ readConfigFile }: FtrConfigProviderContext) {
  const xpackFunctionalConfig = await readConfigFile(
    require.resolve('../../functional/config.base.ts')
  );

  // Preconfigured connectors hide their config from other plugins unless `exposeConfig` is set.
  // The inference plugin reads it to pick request parameters, e.g. max_tokens vs
  // max_completion_tokens from the model behind an Azure OpenAI deployment URL.
  const preconfiguredConnectors = Object.fromEntries(
    Object.entries(getPreconfiguredConnectorConfig()).map(([id, connector]) => [
      id,
      { ...connector, exposeConfig: true },
    ])
  );

  return {
    ...xpackFunctionalConfig.getAll(),
    mochaOpts: {
      ...xpackFunctionalConfig.get('mochaOpts'),
      // Must stay above the product-doc install waiter (35m) and route idle socket.
      // A 20m Mocha timeout expires together with the old task timeout, so the install
      // response never arrives and the run aborts before after-hooks.
      timeout: 45 * 60 * 1000,
      hookTimeout: 45 * 60 * 1000,
    },
    services,
    testFiles: [require.resolve('./tests')],
    esTestCluster: {
      ...xpackFunctionalConfig.get('esTestCluster'),
      serverArgs: [
        ...xpackFunctionalConfig.get('esTestCluster.serverArgs'),
        `xpack.inference.elastic.url=${EIS_QA_URL}`,
      ],
    },
    kbnTestServer: {
      ...xpackFunctionalConfig.get('kbnTestServer'),
      serverArgs: [
        ...xpackFunctionalConfig.get('kbnTestServer.serverArgs'),
        `--xpack.actions.preconfigured=${JSON.stringify(preconfiguredConnectors)}`,
        // This suite installs product docs itself. Startup auto-install holds the same
        // cluster-wide lock and the explicit install then waits until Mocha times out.
        '--xpack.productDocBase.autoInstallEnabled=false',
        // The explicit install must exercise the real artifacts, not the test stub
        '--xpack.productDocBase.artifactRepositoryUrl=https://kibana-knowledge-base-artifacts.elastic.co',
      ],
    },
  };
}

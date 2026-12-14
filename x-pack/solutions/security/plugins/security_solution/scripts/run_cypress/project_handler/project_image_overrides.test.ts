/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolingLog } from '@kbn/tooling-log';
import { CloudHandler } from './cloud_project_handler';
import type { CreateProjectRequestBody, ProjectHandler } from './project_handler';
import { ProxyHandler } from './proxy_project_handler';

const KIBANA_IMAGE = 'docker.elastic.co/kibana-ci/kibana-serverless:git-16454ea716d9';
const ELASTICSEARCH_IMAGE =
  'docker.elastic.co/elasticsearch-ci/elasticsearch-serverless:git-0123456789ab';
const COMMIT = 'abcdef0123456789abcdef0123456789abcdef01';
const KIBANA_IMAGE_FROM_COMMIT = 'docker.elastic.co/kibana-ci/kibana-serverless:git-abcdef012345';

const IMAGE_OVERRIDE_ENV_VARS = [
  'ELASTICSEARCH_DOCKER_IMAGE',
  'KIBANA_DOCKER_IMAGE',
  'KIBANA_MKI_IMAGE_COMMIT',
  'KIBANA_MKI_QUALITY_GATE',
  'KIBANA_MKI_QUALITY_GATE_MONITORING',
] as const;

const cloudResponse = {
  name: 'test-project',
  id: 'project-id',
  region_id: 'aws-eu-west-1',
  endpoints: { elasticsearch: 'https://es.test', kibana: 'https://kb.test' },
  type: 'security',
};

const proxyResponse = {
  name: 'test-project',
  project_id: 'project-id',
  region_id: 'aws-eu-west-1',
  elasticsearch_endpoint: 'https://es.test',
  kibana_endpoint: 'https://kb.test',
  project_type: 'security',
  id: 1,
  organization_id: 2,
  organization_name: 'test-org',
};

const mockedFetch = jest.spyOn(global, 'fetch');

const getCreateProjectRequestBody = (): CreateProjectRequestBody => {
  expect(mockedFetch).toHaveBeenCalledTimes(1);
  const [, init] = mockedFetch.mock.calls[0];
  if (typeof init?.body !== 'string') {
    throw new Error('Expected the create project request to have a JSON body');
  }
  return JSON.parse(init.body);
};

describe.each<[string, () => ProjectHandler, object]>([
  ['CloudHandler', () => new CloudHandler('api-key', 'https://cloud.test'), cloudResponse],
  [
    'ProxyHandler',
    () => new ProxyHandler('https://proxy.test', 'client-id', 'secret'),
    proxyResponse,
  ],
])('%s image overrides on project creation', (_name, createHandler, responseBody) => {
  const originalEnv = process.env;
  let handler: ProjectHandler;

  beforeEach(() => {
    jest.resetAllMocks();
    mockedFetch.mockImplementation(
      async () => new Response(JSON.stringify(responseBody), { status: 200 })
    );

    process.env = { ...originalEnv };
    for (const envVar of IMAGE_OVERRIDE_ENV_VARS) {
      delete process.env[envVar];
    }

    handler = createHandler();
    handler.log = new ToolingLog();
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('sends no overrides when no image is requested', async () => {
    await handler.createSecurityProject('test-project');

    expect(getCreateProjectRequestBody().overrides).toBeUndefined();
  });

  it('overrides the Elasticsearch image with ELASTICSEARCH_DOCKER_IMAGE', async () => {
    process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;

    await handler.createSecurityProject('test-project');

    expect(getCreateProjectRequestBody().overrides).toEqual({
      elasticsearch: { docker_image: ELASTICSEARCH_IMAGE },
    });
  });

  it('sends no overrides when ELASTICSEARCH_DOCKER_IMAGE is empty', async () => {
    process.env.ELASTICSEARCH_DOCKER_IMAGE = '';

    await handler.createSecurityProject('test-project');

    expect(getCreateProjectRequestBody().overrides).toBeUndefined();
  });

  it('overrides only the Kibana image with KIBANA_DOCKER_IMAGE', async () => {
    process.env.KIBANA_DOCKER_IMAGE = KIBANA_IMAGE;

    await handler.createSecurityProject('test-project');

    expect(getCreateProjectRequestBody().overrides).toEqual({
      kibana: { docker_image: KIBANA_IMAGE },
    });
  });

  it('overrides both images when both variables are set', async () => {
    process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;
    process.env.KIBANA_DOCKER_IMAGE = KIBANA_IMAGE;

    await handler.createSecurityProject('test-project');

    expect(getCreateProjectRequestBody().overrides).toEqual({
      kibana: { docker_image: KIBANA_IMAGE },
      elasticsearch: { docker_image: ELASTICSEARCH_IMAGE },
    });
  });

  it('keeps the Kibana image built from KIBANA_MKI_IMAGE_COMMIT', async () => {
    process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;
    process.env.KIBANA_MKI_IMAGE_COMMIT = COMMIT;

    await handler.createSecurityProject('test-project');

    expect(getCreateProjectRequestBody().overrides).toEqual({
      kibana: { docker_image: KIBANA_IMAGE_FROM_COMMIT },
      elasticsearch: { docker_image: ELASTICSEARCH_IMAGE },
    });
  });

  it('keeps the Kibana image built from the commit argument', async () => {
    process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;

    await handler.createSecurityProject('test-project', undefined, COMMIT);

    expect(getCreateProjectRequestBody().overrides).toEqual({
      kibana: { docker_image: KIBANA_IMAGE_FROM_COMMIT },
      elasticsearch: { docker_image: ELASTICSEARCH_IMAGE },
    });
  });

  it('overrides both images on a monitoring quality gate run', async () => {
    process.env.KIBANA_MKI_QUALITY_GATE = '1';
    process.env.KIBANA_MKI_QUALITY_GATE_MONITORING = '1';
    process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;
    process.env.KIBANA_DOCKER_IMAGE = KIBANA_IMAGE;

    await handler.createSecurityProject('test-project');

    expect(getCreateProjectRequestBody().overrides).toEqual({
      kibana: { docker_image: KIBANA_IMAGE },
      elasticsearch: { docker_image: ELASTICSEARCH_IMAGE },
    });
  });

  it('sends no overrides on a blocking quality gate run', async () => {
    process.env.KIBANA_MKI_QUALITY_GATE = '1';
    process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;
    process.env.KIBANA_DOCKER_IMAGE = KIBANA_IMAGE;
    process.env.KIBANA_MKI_IMAGE_COMMIT = COMMIT;

    await handler.createSecurityProject('test-project');

    expect(getCreateProjectRequestBody().overrides).toBeUndefined();
  });
});

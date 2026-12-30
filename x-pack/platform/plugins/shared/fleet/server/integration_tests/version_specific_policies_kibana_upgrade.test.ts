/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import execa from 'execa';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import semver from 'semver';

import type { Client } from '@elastic/elasticsearch';
import { kibanaPackageJson } from '@kbn/repo-info';
import {
  type TestElasticsearchUtils,
  type createRoot,
  createRootWithCorePlugins,
  createTestServers,
} from '@kbn/core-test-helpers-kbn-server';

import {
  AGENTS_INDEX,
  AGENT_POLICY_INDEX,
  AGENT_POLICY_VERSION_SEPARATOR,
} from '../../common/constants';
import { INGEST_SAVED_OBJECT_INDEX } from '../constants';

import { getSupertestWithAdminUser, useDockerRegistry, waitForFleetSetup } from './helpers';

const API_VERSION = '2023-10-31';
const TEST_PACKAGES_DIR = path.resolve(
  __dirname,
  '../../../../../test/fleet_api_integration/apis/fixtures/test_packages'
);
// `conditions.agent.version: ^9.3.0` in the manifest: the input is filtered out per agent version
const PACKAGE_NAME = 'agent_version_condition';
const PACKAGE_VERSION = '1.1.0';
const INPUT_TYPE = 'test_input';
// `{{#semverSatisfies _meta.agent.version "^9.3.0"}}` around the `program` of the stream template:
// the inputs are compiled per agent version into `inputs_for_versions`
const TEMPLATE_PACKAGE_NAME = 'auth0';
const TEMPLATE_PACKAGE_VERSION = '1.26.0';
// Fleet rejects uploads under the name of a package of the registry: the test packages are renamed
const toUploadName = (name: string) => `upgrade_test_${name}`;
// Fleet accepts one package upload every 10 seconds
const UPLOAD_RETRY_AFTER_MS = 11000;
const PACKAGE_POLICY_SO_TYPE = 'fleet-package-policies';
const POLL_TIMEOUT_MS = 3 * 60 * 1000;
const POLL_INTERVAL_MS = 2000;

interface FleetPolicyDoc {
  policy_id: string;
  policy_base_id?: string;
  revision_idx: number;
  data: { inputs: Array<{ type?: string; name?: string; streams?: Array<{ program?: string }> }> };
}

interface FleetAgentDoc {
  policy_id: string;
  policy_base_id?: string;
}

const waitFor = async <T>(description: string, check: () => Promise<T | undefined>): Promise<T> => {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result !== undefined) {
        return result;
      }
    } catch (error) {
      last = error;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  throw new Error(`Timed out waiting for ${description}${last ? `: ${last}` : ''}`);
};

const buildTestPackageArchive = async (name: string, version: string): Promise<Buffer> => {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fleet-vsp-upgrade-'));
  try {
    const packageDirName = `${toUploadName(name)}-${version}`;
    const packageDir = path.join(workDir, packageDirName);
    await fs.cp(path.join(TEST_PACKAGES_DIR, name, version), packageDir, { recursive: true });
    const manifestPath = path.join(packageDir, 'manifest.yml');
    const manifest = await fs.readFile(manifestPath, 'utf8');
    await fs.writeFile(manifestPath, manifest.replace(/^name:.*$/m, `name: ${toUploadName(name)}`));
    const { stdout } = await execa('tar', ['-czf', '-', '-C', workDir, packageDirName], {
      encoding: null,
    });
    return stdout;
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
};

/**
 * A Kibana upgrade starts on the documents an older Kibana left: package policies compiled for the
 * agent versions of the older release only, `.fleet-policies` documents and agents without
 * `policy_base_id`, agents upgraded on a variant of their previous version. The new Kibana must
 * repair them without anybody editing a policy.
 */
const kibanaVersion = semver.coerce(kibanaPackageJson.version)!;
// The test packages have `^9.3.0` conditions, which the current and the previous minor have to meet
const describeWhenConditionsMet = semver.satisfies(
  `${kibanaVersion.major}.${kibanaVersion.minor - 1}.0`,
  '^9.3.0'
)
  ? describe
  : describe.skip;

describeWhenConditionsMet('version specific policies after a Kibana upgrade', () => {
  let esServer: TestElasticsearchUtils;
  let root: ReturnType<typeof createRoot> | undefined;
  let esClient: Client;
  let agentPolicyId: string;
  let packagePolicyId: string;
  let templatePackagePolicyId: string;
  let currentMinor: string;
  let previousMinor: string;
  let currentVersion: string;

  const registryUrl = useDockerRegistry();

  const startKibana = async () => {
    root = createRootWithCorePlugins(
      {
        xpack: {
          fleet: {
            registryUrl,
            internal: { registry: { kibanaVersionCheckEnabled: false } },
            versionSpecificPolicyAssignment: { taskInterval: '5s' },
          },
        },
        logging: {
          loggers: [{ name: 'plugins.fleet', level: 'info' }],
        },
      },
      { oss: false }
    );
    await root.preboot();
    await root.setup();
    await root.start();
    await waitForFleetSetup(root);
  };

  const stopKibana = async () => {
    await root?.shutdown();
    root = undefined;
  };

  const api = (method: 'get' | 'post' | 'put', apiPath: string) =>
    getSupertestWithAdminUser(root!, method, apiPath)
      .set('kbn-xsrf', 'xx')
      .set('elastic-api-version', API_VERSION);

  const getAgent = async (id: string) =>
    (await esClient.get<FleetAgentDoc>({ index: AGENTS_INDEX, id }))._source!;

  /** Latest `.fleet-policies` doc of the agent policy and each of its variants. */
  const getPolicyDocs = async () => {
    await esClient.indices.refresh({ index: AGENT_POLICY_INDEX });
    const response = await esClient.search<FleetPolicyDoc>({
      index: AGENT_POLICY_INDEX,
      size: 100,
      // by `policy_id`: the documents of an older Kibana have no `policy_base_id`
      query: {
        bool: {
          should: [
            { term: { policy_id: agentPolicyId } },
            { prefix: { policy_id: `${agentPolicyId}${AGENT_POLICY_VERSION_SEPARATOR}` } },
          ],
        },
      },
      sort: [{ revision_idx: 'desc' }],
    });
    return response.hits.hits.map(({ _source }) => _source!);
  };

  const getLatestPolicyDoc = async (policyId: string) =>
    (await getPolicyDocs()).find((doc) => doc.policy_id === policyId);

  const indexAgent = async (id: string, version: string, policyId: string) => {
    await esClient.index({
      index: AGENTS_INDEX,
      id,
      refresh: 'wait_for',
      document: {
        id,
        type: 'PERMANENT',
        active: true,
        enrolled_at: new Date().toISOString(),
        last_checkin: new Date().toISOString(),
        last_checkin_status: 'online',
        policy_id: policyId,
        policy_revision_idx: 1,
        agent: { id, version },
        local_metadata: { elastic: { agent: { version, upgradeable: true } } },
      },
    });
  };

  beforeAll(async () => {
    const { startES } = createTestServers({
      adjustTimeout: (t) => jest.setTimeout(t),
      settings: { es: { license: 'trial' }, kbn: {} },
    });
    esServer = await startES();
    esClient = esServer.es.getClient();
    await startKibana();

    const { body: status } = await api('get', '/api/status').expect(200);
    const { major, minor } = semver.coerce(status.version.number)!;
    currentMinor = `${major}.${minor}`;
    previousMinor = `${major}.${minor - 1}`;
    currentVersion = `${currentMinor}.0`;

    // The state of the older release: a policy with an agent version condition and an agent of the
    // previous minor on its variant
    await api('post', '/api/fleet/epm/packages')
      .set('content-type', 'application/gzip')
      .send(await buildTestPackageArchive(PACKAGE_NAME, PACKAGE_VERSION))
      .expect(200);
    await new Promise((resolve) => setTimeout(resolve, UPLOAD_RETRY_AFTER_MS));
    await api('post', '/api/fleet/epm/packages')
      .set('content-type', 'application/gzip')
      .send(await buildTestPackageArchive(TEMPLATE_PACKAGE_NAME, TEMPLATE_PACKAGE_VERSION))
      .expect(200);
    const { body: agentPolicy } = await api('post', '/api/fleet/agent_policies')
      .send({ name: `vsp-kibana-upgrade-${Date.now()}`, namespace: 'default' })
      .expect(200);
    agentPolicyId = agentPolicy.item.id;
    const { body: packagePolicy } = await api('post', '/api/fleet/package_policies')
      .send({
        name: `${PACKAGE_NAME}-kibana-upgrade`,
        namespace: 'default',
        policy_ids: [agentPolicyId],
        package: { name: toUploadName(PACKAGE_NAME), version: PACKAGE_VERSION },
        inputs: {
          [`${PACKAGE_NAME}-${INPUT_TYPE}`]: {
            enabled: true,
            streams: { [`${toUploadName(PACKAGE_NAME)}.test_stream`]: { enabled: true } },
          },
        },
      })
      .expect(200);
    packagePolicyId = packagePolicy.item.id;
    const { body: templatePackagePolicy } = await api('post', '/api/fleet/package_policies')
      .send({
        name: `${TEMPLATE_PACKAGE_NAME}-kibana-upgrade`,
        namespace: 'default',
        policy_ids: [agentPolicyId],
        package: { name: toUploadName(TEMPLATE_PACKAGE_NAME), version: TEMPLATE_PACKAGE_VERSION },
        inputs: {
          'auth0_events-http_endpoint': { enabled: false },
          'auth0_events-cel': {
            enabled: true,
            streams: {
              [`${toUploadName(TEMPLATE_PACKAGE_NAME)}.logs`]: {
                enabled: true,
                vars: { client_id: 'id', client_secret: 'secret' },
              },
            },
          },
        },
      })
      .expect(200);
    templatePackagePolicyId = templatePackagePolicy.item.id;

    await indexAgent('agent-previous', `${previousMinor}.0`, agentPolicyId);
    await indexAgent('agent-upgraded', `${previousMinor}.0`, agentPolicyId);
    await waitFor('the agents on the variant of the previous minor', async () => {
      const agents = await Promise.all([getAgent('agent-previous'), getAgent('agent-upgraded')]);
      return agents.every(
        ({ policy_id: policyId }) =>
          policyId === `${agentPolicyId}${AGENT_POLICY_VERSION_SEPARATOR}${previousMinor}`
      )
        ? true
        : undefined;
    });
    await stopKibana();

    // What an older Kibana and Fleet Server leave behind
    // 1. the package policies are not compiled for the current minor yet
    await esClient.updateByQuery({
      index: INGEST_SAVED_OBJECT_INDEX,
      refresh: true,
      query: {
        ids: {
          values: [packagePolicyId, templatePackagePolicyId].map(
            (id) => `${PACKAGE_POLICY_SO_TYPE}:${id}`
          ),
        },
      },
      script: {
        source: `if (ctx._source['${PACKAGE_POLICY_SO_TYPE}'].inputs_for_versions != null) {
          ctx._source['${PACKAGE_POLICY_SO_TYPE}'].inputs_for_versions.remove(params.minor)
        }`,
        params: { minor: currentMinor },
      },
    });
    // 2. no variant for the current minor, and no `policy_base_id` on the policy documents
    await esClient.deleteByQuery({
      index: AGENT_POLICY_INDEX,
      refresh: true,
      query: {
        term: { policy_id: `${agentPolicyId}${AGENT_POLICY_VERSION_SEPARATOR}${currentMinor}` },
      },
    });
    await esClient.updateByQuery({
      index: AGENT_POLICY_INDEX,
      refresh: true,
      query: { term: { policy_base_id: agentPolicyId } },
      script: { source: "ctx._source.remove('policy_base_id')" },
    });
    // 3. agents without `policy_base_id`: one enrolled by an older Fleet Server on the base policy,
    //    one upgraded to the current version outside the upgrade window, on the previous variant
    await indexAgent('agent-new', currentVersion, agentPolicyId);
    await esClient.update({
      index: AGENTS_INDEX,
      id: 'agent-upgraded',
      refresh: 'wait_for',
      script: {
        source: `ctx._source.remove('policy_base_id');
          ctx._source.agent.version = params.version;
          ctx._source.local_metadata.elastic.agent.version = params.version;`,
        params: { version: currentVersion },
      },
    });
    await esClient.updateByQuery({
      index: AGENTS_INDEX,
      refresh: true,
      query: { ids: { values: ['agent-previous'] } },
      script: { source: "ctx._source.remove('policy_base_id')" },
    });

    await startKibana();
  });

  afterAll(async () => {
    await stopKibana();
    await esServer?.stop();
  });

  it('backfills policy_base_id on the policy documents and the agents', async () => {
    await waitFor('policy_base_id on every policy document', async () => {
      const docs = await getPolicyDocs();
      return docs.length > 0 && docs.every((doc) => doc.policy_base_id === agentPolicyId)
        ? true
        : undefined;
    });
    await waitFor('policy_base_id on every agent', async () => {
      const agents = await Promise.all(
        ['agent-new', 'agent-upgraded', 'agent-previous'].map(getAgent)
      );
      return agents.every((agent) => agent.policy_base_id === agentPolicyId) ? true : undefined;
    });
  });

  it('moves the agents of the current version to its variant, compiled with the input', async () => {
    const currentVariantId = `${agentPolicyId}${AGENT_POLICY_VERSION_SEPARATOR}${currentMinor}`;
    await waitFor('the agents of the current version on its variant', async () => {
      const agents = await Promise.all([getAgent('agent-new'), getAgent('agent-upgraded')]);
      return agents.every(({ policy_id: policyId }) => policyId === currentVariantId)
        ? true
        : undefined;
    });
    expect((await getAgent('agent-previous')).policy_id).toBe(
      `${agentPolicyId}${AGENT_POLICY_VERSION_SEPARATOR}${previousMinor}`
    );

    const variant = await getLatestPolicyDoc(currentVariantId);
    expect(variant?.data.inputs.map(({ type }) => type)).toContain(INPUT_TYPE);
  });

  it('updates the agent policy and recompiles every variant', async () => {
    const before = await getPolicyDocs();
    const revisionBefore = Math.max(...before.map(({ revision_idx: revision }) => revision));

    await api('put', `/api/fleet/agent_policies/${agentPolicyId}`)
      .send({ name: `vsp-kibana-upgrade-edited-${Date.now()}`, namespace: 'default' })
      .expect(200);

    for (const minor of [currentMinor, previousMinor]) {
      const variant = await waitFor(`the variant of ${minor} recompiled`, async () => {
        const doc = await getLatestPolicyDoc(
          `${agentPolicyId}${AGENT_POLICY_VERSION_SEPARATOR}${minor}`
        );
        return doc && doc.revision_idx > revisionBefore ? doc : undefined;
      });
      expect(variant.data.inputs.map(({ type }) => type)).toContain(INPUT_TYPE);
      // the template condition lets the `program` of the stream through for both minors
      const templateInput = variant.data.inputs.find(
        ({ name }) => name === `${TEMPLATE_PACKAGE_NAME}-kibana-upgrade`
      );
      expect(templateInput?.streams?.[0]?.program).toBeDefined();
    }

    // the inputs of the template package are compiled for the current minor again
    const { _source: packagePolicySO } = await esClient.get<
      Record<string, { inputs_for_versions?: Record<string, unknown> }>
    >({
      index: INGEST_SAVED_OBJECT_INDEX,
      id: `${PACKAGE_POLICY_SO_TYPE}:${templatePackagePolicyId}`,
    });
    expect(
      Object.keys(packagePolicySO?.[PACKAGE_POLICY_SO_TYPE].inputs_for_versions ?? {})
    ).toContain(currentMinor);
  });
});

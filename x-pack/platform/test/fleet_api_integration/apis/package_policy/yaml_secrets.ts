/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { Client } from '@elastic/elasticsearch';
import expect from '@kbn/expect';
import { v4 as uuidv4 } from 'uuid';

import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import { enableSecrets, skipIfNoDockerRegistry } from '../../helpers';
import { cleanFleetIndices } from '../space_awareness/helpers';

const PKG_NAME = 'secrets';
const PKG_VERSION = '1.1.0';
const SIMPLIFIED_INPUT_ID = 'secrets-test_input';
const DATASET = 'secrets.log';

const secretVar = (id: string) => `$co.elastic.secret{${id}}`;

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const es: Client = getService('es');
  const supertest = getService('supertest');
  const kibanaServer = getService('kibanaServer');
  const fleetAndAgents = getService('fleetAndAgents');

  const createAgentPolicy = async (): Promise<string> => {
    const { body } = await supertest
      .post('/api/fleet/agent_policies')
      .set('kbn-xsrf', 'xxxx')
      .send({ name: `yaml-secrets-${uuidv4()}`, namespace: 'default' })
      .expect(200);
    return body.item.id;
  };

  const deleteAgentPolicy = async (agentPolicyId: string) => {
    await supertest
      .post('/api/fleet/agent_policies/delete')
      .set('kbn-xsrf', 'xxxx')
      .send({ agentPolicyId });
  };

  const simplifiedBody = (
    agentPolicyId: string,
    name: string,
    streamVarYamlSecret: unknown,
    extraVars?: {
      package_var_secret?: unknown;
      package_var_non_secret?: unknown;
      input_var_secret?: unknown;
      input_var_non_secret?: unknown;
      stream_var_secret?: unknown;
      stream_var_non_secret?: unknown;
    }
  ) => ({
    name,
    description: '',
    namespace: 'default',
    policy_id: agentPolicyId,
    vars: {
      package_var_secret: extraVars?.package_var_secret ?? 'package_secret_val',
      package_var_non_secret: extraVars?.package_var_non_secret ?? 'package_non_secret_val',
    },
    inputs: {
      [SIMPLIFIED_INPUT_ID]: {
        enabled: true,
        vars: {
          input_var_secret: extraVars?.input_var_secret ?? 'input_secret_val',
          input_var_non_secret: extraVars?.input_var_non_secret ?? 'input_non_secret_val',
        },
        streams: {
          [DATASET]: {
            enabled: true,
            vars: {
              stream_var_secret: extraVars?.stream_var_secret ?? 'stream_secret_val',
              stream_var_non_secret: extraVars?.stream_var_non_secret ?? 'stream_non_secret_val',
              stream_var_yaml_secret: streamVarYamlSecret,
            },
          },
        },
      },
    },
    package: { name: PKG_NAME, version: PKG_VERSION },
  });

  describe('Package Policy - structured YAML secret variables', () => {
    skipIfNoDockerRegistry(providerContext);
    let agentPolicyId: string;

    before(async () => {
      await kibanaServer.savedObjects.cleanStandardList();
      await cleanFleetIndices(es);
      await fleetAndAgents.setup();
      await enableSecrets(providerContext);
      agentPolicyId = await createAgentPolicy();
    });

    after(async () => {
      if (agentPolicyId) await deleteAgentPolicy(agentPolicyId);
      await kibanaServer.savedObjects.cleanStandardList();
      await cleanFleetIndices(es);
    });

    it('extracts structured YAML secret leaves, compiles placeholders, and round-trips through simplified format', async () => {
      const yamlValue = JSON.stringify({
        Authorization: 'Bearer top-secret-token',
        'X-Api-Key': 'api-key-123',
        'X-Retry': 3,
      });

      const { body: createBody } = await supertest
        .post('/api/fleet/package_policies')
        .set('kbn-xsrf', 'xxxx')
        .send(simplifiedBody(agentPolicyId, `yaml-secret-create-${uuidv4()}`, yamlValue))
        .expect(200);

      const policyId = createBody.item.id;
      const yamlSecretVar = createBody.item.inputs[0].streams[0].vars.stream_var_yaml_secret;
      expect(yamlSecretVar.type).to.eql('yaml');
      expect(yamlSecretVar.value.isSecretRef).to.eql(true);
      expect(yamlSecretVar.value.ids).to.be.an('array');
      expect(yamlSecretVar.value.ids.length).to.eql(2);
      expect(yamlSecretVar.value.yaml).to.not.contain('top-secret-token');
      expect(yamlSecretVar.value.yaml).to.not.contain('api-key-123');

      const [authSecretId, apiKeySecretId] = yamlSecretVar.value.ids;
      expect(createBody.item.inputs[0].streams[0].compiled_stream.stream_var_yaml_secret).to.eql({
        Authorization: secretVar(authSecretId),
        'X-Api-Key': secretVar(apiKeySecretId),
        'X-Retry': 3,
      });

      const secretRefIds = createBody.item.secret_references.map((ref: { id: string }) => ref.id);
      expect(secretRefIds).to.contain(authSecretId);
      expect(secretRefIds).to.contain(apiKeySecretId);

      // Simplified GET returns the structured secret reference shape directly
      const { body: simplifiedGetBody } = await supertest
        .get(`/api/fleet/package_policies/${policyId}?format=simplified`)
        .expect(200);

      const simplifiedYamlRef =
        simplifiedGetBody.item.inputs[SIMPLIFIED_INPUT_ID].streams[DATASET].vars
          .stream_var_yaml_secret;
      expect(simplifiedYamlRef).to.eql(yamlSecretVar.value);

      // Round-tripping the structured secret ref unchanged on PUT preserves the existing secret IDs
      const { body: updateSameBody } = await supertest
        .put(`/api/fleet/package_policies/${policyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send(
          simplifiedBody(agentPolicyId, createBody.item.name, simplifiedYamlRef, {
            package_var_secret: simplifiedGetBody.item.vars.package_var_secret,
            package_var_non_secret: simplifiedGetBody.item.vars.package_var_non_secret,
            input_var_secret:
              simplifiedGetBody.item.inputs[SIMPLIFIED_INPUT_ID].vars.input_var_secret,
            input_var_non_secret:
              simplifiedGetBody.item.inputs[SIMPLIFIED_INPUT_ID].vars.input_var_non_secret,
            stream_var_secret:
              simplifiedGetBody.item.inputs[SIMPLIFIED_INPUT_ID].streams[DATASET].vars
                .stream_var_secret,
            stream_var_non_secret:
              simplifiedGetBody.item.inputs[SIMPLIFIED_INPUT_ID].streams[DATASET].vars
                .stream_var_non_secret,
          })
        )
        .expect(200);

      expect(updateSameBody.item.inputs[0].streams[0].vars.stream_var_yaml_secret.value).to.eql(
        yamlSecretVar.value
      );

      // Rotating the YAML secret creates new secret IDs and updates compiled_stream
      const rotatedYaml = JSON.stringify({ Authorization: 'Bearer rotated-token' });
      const { body: rotatedBody } = await supertest
        .put(`/api/fleet/package_policies/${policyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send(simplifiedBody(agentPolicyId, createBody.item.name, rotatedYaml))
        .expect(200);

      const rotatedRef = rotatedBody.item.inputs[0].streams[0].vars.stream_var_yaml_secret.value;
      expect(rotatedRef.isSecretRef).to.eql(true);
      expect(rotatedRef.ids.length).to.eql(1);
      expect(rotatedRef.ids[0]).to.not.eql(authSecretId);
      expect(rotatedBody.item.inputs[0].streams[0].compiled_stream.stream_var_yaml_secret).to.eql({
        Authorization: secretVar(rotatedRef.ids[0]),
      });
    });

    it('rejects a structured YAML secret ref containing plaintext strings or unlisted secret IDs', async () => {
      const { body: createBody } = await supertest
        .post('/api/fleet/package_policies')
        .set('kbn-xsrf', 'xxxx')
        .send(
          simplifiedBody(
            agentPolicyId,
            `yaml-secret-invalid-${uuidv4()}`,
            JSON.stringify({ Authorization: 'Bearer valid-secret' })
          )
        )
        .expect(200);

      const policyId = createBody.item.id;
      const validId = createBody.item.inputs[0].streams[0].vars.stream_var_yaml_secret.value.ids[0];

      // Plaintext string leaf inside structured secret ref yaml
      await supertest
        .put(`/api/fleet/package_policies/${policyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send(
          simplifiedBody(agentPolicyId, createBody.item.name, {
            isSecretRef: true,
            ids: [validId],
            yaml: JSON.stringify({
              Authorization: secretVar(validId),
              'X-Plaintext': 'not-a-placeholder',
            }),
          })
        )
        .expect(400);

      // Unlisted secret ID smuggled via YAML Unicode escape
      await supertest
        .put(`/api/fleet/package_policies/${policyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send(
          simplifiedBody(agentPolicyId, createBody.item.name, {
            isSecretRef: true,
            ids: [validId],
            yaml: `{"Authorization":"${secretVar(validId)}","X-Stolen":"\\u0024co.elastic.secret{unlisted-id}"}`,
          })
        )
        .expect(400);
    });
  });
}

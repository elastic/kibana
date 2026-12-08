/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FullAgentPolicy } from '../types';

import type { YamlModule } from './yaml_utils';
import { createYamlKeysSorter, toYaml } from './yaml_utils';

const POLICY_KEYS_ORDER = [
  'id',
  'name',
  'revision',
  'dataset',
  'type',
  'outputs',
  'fleet',
  'output_permissions',
  'agent',
  'inputs',
  'enabled',
  'use_output',
  'meta',
  'input',
  'download',
  'signed',
];

export const fullAgentPolicyToYaml = (
  policy: FullAgentPolicy,
  yaml: YamlModule,
  apiKey?: string,
  encodedApiKey?: string
): string => {
  const sortYamlKeys = createYamlKeysSorter(POLICY_KEYS_ORDER, yaml);
  // The assembled policy can reuse the same object by reference (e.g. an ES
  // privileges object shared between `inputs` and `output_permissions`). With
  // anchors enabled, the custom key sorter can emit the alias before its anchor,
  // which makes serialization throw "Unresolved alias". Inline duplicates instead;
  // anchors/aliases are undesirable in an agent-consumed policy anyway.
  const yamlText = toYaml(
    policy,
    {
      sortMapEntries: sortYamlKeys,
      strict: false,
      schema: 'yaml-1.1',
      aliasDuplicateObjects: false,
    },
    yaml
  );
  const formattedYml = apiKey ? replaceApiKey(yamlText, apiKey, encodedApiKey) : yamlText;

  if (!policy?.secret_references?.length) return formattedYml;

  return _formatSecrets(policy.secret_references, formattedYml);
};

function _formatSecrets(
  secretRefs: NonNullable<FullAgentPolicy['secret_references']>,
  ymlText: string
) {
  let formattedText = ymlText;
  const secretIds = secretRefs.map((ref) => ref.id);

  secretIds.forEach((secretId, idx) => {
    const regex = new RegExp(`\\$co\\.elastic\\.secret\\{${secretId}\\}`, 'g');
    formattedText = formattedText.replace(regex, `\${SECRET_${idx}}`);
  });

  return formattedText;
}

// `apiKey` is in `id:api_key` form, which Elasticsearch outputs take as is. The OTel
// Elasticsearch exporter takes `encodedApiKey`, the base64 encoded form.
function replaceApiKey(ymlText: string, apiKey: string, encodedApiKey?: string) {
  const replaced = ymlText.replace(/\$\{API_KEY}/g, `'${apiKey}'`);
  return encodedApiKey
    ? replaced.replace(/\$\{ENCODED_API_KEY}/g, `'${encodedApiKey}'`)
    : replaced;
}

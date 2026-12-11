/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { stringify } from 'yaml';
import type { BuildkiteAgentTargetingRule } from './buildkite/index.ts';
import { BuildkiteClient } from './buildkite/index.ts';
import { FIPS_VERSION, prHasFIPSLabel } from './pr_labels.ts';
import { pdBalanced, spotZones } from './step-library/presets.ts';

export const ELASTIC_IMAGES_QA_PROJECT = 'elastic-images-qa';
export const USE_QA_IMAGE_GH_LABEL = 'ci:use-qa-image';
export const ELASTIC_IMAGES_PROD_PROJECT = 'elastic-images-prod';
export const FIPS_140_3_IMAGE = 'family/kibana-fips-140-3-ubuntu-2404';
export const FIPS_140_2_IMAGE = 'family/kibana-fips-140-2-ubuntu-2404';

// constrain AgentImageConfig to the type that doesn't have the `queue` property
// THROWAWAY: comment-only change so the PR diff is not empty (an empty diff is skippable and runs no CI).
export const DEFAULT_AGENT_IMAGE_CONFIG: BuildkiteAgentTargetingRule = {
  provider: 'gcp',
  image: 'family/kibana-ubuntu-2404',
  imageProject: ELASTIC_IMAGES_PROD_PROJECT,
  // Boot disk (GB). Without it the agent manager provisions 100 GB. PR jobs peak at ~66 GB, so
  // 85 GB leaves ample headroom. Steps that need more set their own `diskSizeGb`.
  diskSizeGb: 85,
  // THROWAWAY: opts the VM into Citadel enforced egress (gobld binds the secure tag).
  citadelEnforced: 'true',
};

const getFIPSImage = () => {
  let image: string;

  if (
    process.env.TEST_ENABLE_FIPS_VERSION === FIPS_VERSION.THREE ||
    prHasFIPSLabel(FIPS_VERSION.THREE)
  ) {
    image = FIPS_140_3_IMAGE;
  } else {
    image = FIPS_140_2_IMAGE;
  }

  return {
    ...DEFAULT_AGENT_IMAGE_CONFIG,
    image,
    // FIPS image disk usage has not been measured; keep the agent manager default.
    diskSizeGb: undefined,
  };
};

// Narrow the return type with overloads
function getAgentImageConfig(): BuildkiteAgentTargetingRule;
function getAgentImageConfig(options: { returnYaml: true }): string;
function getAgentImageConfig({ returnYaml = false } = {}): string | BuildkiteAgentTargetingRule {
  const bk = new BuildkiteClient();
  const prLabels = process.env.GITHUB_PR_LABELS ?? '';
  const useFipsImage = process.env.TEST_ENABLE_FIPS_VERSION?.match(
    new RegExp(`^${FIPS_VERSION.TWO}|${FIPS_VERSION.THREE}$`)
  );
  const useQaImage =
    process.env.USE_QA_IMAGE_FOR_PR?.match(/(1|true)/i) || prLabels.includes(USE_QA_IMAGE_GH_LABEL);
  let config: BuildkiteAgentTargetingRule;

  if (useFipsImage || prHasFIPSLabel()) {
    config = getFIPSImage();

    bk.setAnnotation(
      'agent image config',
      'info',
      '#### FIPS Agents Enabled<br />\nFIPS mode can produce new test failures. If you did not intend this remove ```TEST_ENABLE_FIPS_VERSION``` environment variable and/or the ```ci:enable-fips-<version>-agent``` Github label.'
    );
  } else {
    config = { ...DEFAULT_AGENT_IMAGE_CONFIG };
  }

  if (useQaImage) {
    config = { ...config, imageProject: ELASTIC_IMAGES_QA_PROJECT };
  }

  if (returnYaml) {
    return stringify({ agents: config });
  }

  return config;
}

const expandAgentQueue = (queueName: string = 'n2-4-spot', diskSizeGb?: number) => {
  const [kind, cores, addition] = queueName.split('-');
  const zonesToUse = spotZones.n2.join(',');
  const additionalProps =
    {
      spot: { preemptible: true, spotZones: zonesToUse, ...pdBalanced },
      virt: { enableNestedVirtualization: true, spotZones: zonesToUse },
    }[addition] || {};

  return {
    ...getAgentImageConfig(),
    machineType: `${kind}-standard-${cores}`,
    ...(diskSizeGb ? { diskSizeGb } : {}),
    ...additionalProps,
  };
};

export { getAgentImageConfig, expandAgentQueue };

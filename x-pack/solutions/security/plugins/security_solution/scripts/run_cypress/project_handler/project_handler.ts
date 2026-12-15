/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolingLog } from '@kbn/tooling-log';

export interface ProductType {
  product_line: string;
  product_tier: string;
}

export interface OverrideEntry {
  docker_image: string;
}

export interface ProductOverrides {
  kibana?: OverrideEntry;
  elasticsearch?: OverrideEntry;
  fleet?: OverrideEntry;
  cluster?: OverrideEntry;
}

export interface CreateProjectRequestBody {
  name: string;
  region_id: string;
  product_types?: ProductType[];
  overrides?: ProductOverrides;
}

export interface Project {
  name: string;
  id: string;
  region: string;
  es_url: string;
  kb_url: string;
  product: string;
  proxy_id?: number;
  proxy_org_id?: number;
  proxy_org_name?: string;
}

export interface Credentials {
  username: string;
  password: string;
}

// Only a full image reference from the Elastic registry can be requested for a test project.
const DOCKER_IMAGE_PATTERN =
  /^docker\.elastic\.co\/[a-z0-9][a-z0-9._\/-]*:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

type ImageOverrideEnvVar = 'KIBANA_DOCKER_IMAGE' | 'ELASTICSEARCH_DOCKER_IMAGE';

const IMAGE_OVERRIDE_ENV_VARS: readonly ImageOverrideEnvVar[] = [
  'KIBANA_DOCKER_IMAGE',
  'ELASTICSEARCH_DOCKER_IMAGE',
];

const getImageFromEnv = (envVar: ImageOverrideEnvVar): string | undefined => {
  const image = process.env[envVar];
  if (!image) {
    return undefined;
  }

  if (!DOCKER_IMAGE_PATTERN.test(image)) {
    const received = JSON.stringify(image);
    throw new Error(
      `${envVar} must be a full image reference such as docker.elastic.co/<repository>:<tag>, received ${received}`
    );
  }

  return image;
};

export class ProjectHandler {
  private readonly DEFAULT_ERROR_MSG: string =
    'The method needs to be overriden when the class is inherited!';

  baseEnvUrl: string;
  log: ToolingLog;

  constructor(baseEnvUrl: string) {
    this.baseEnvUrl = baseEnvUrl;
    this.log = new ToolingLog({
      level: 'info',
      writeTo: process.stdout,
    });
  }

  // Builds the image overrides for a new project from the environment variables set by the MKI pipelines and rejects malformed images.
  protected getImageOverrides(commit?: string): ProductOverrides | undefined {
    // When the quality gate runs there are no image overrides, unless it is running for the daily monitoring.
    // The tests will be executed against the images which are already promoted to QA.
    const monitoringQualityGate = process.env.KIBANA_MKI_QUALITY_GATE_MONITORING === '1';
    const qualityGate = process.env.KIBANA_MKI_QUALITY_GATE === '1' && !monitoringQualityGate;
    if (qualityGate) {
      for (const envVar of IMAGE_OVERRIDE_ENV_VARS) {
        const ignoredImage = process.env[envVar];
        if (ignoredImage) {
          this.log.warning(
            `${envVar} (${ignoredImage}) is ignored on a blocking quality gate run. The project uses the images which are already promoted to QA.`
          );
        }
      }
      return undefined;
    }

    const overrides: ProductOverrides = {};

    // KIBANA_DOCKER_IMAGE takes highest priority -- it is a fully qualified image tag.
    const kibanaImageOverride = getImageFromEnv('KIBANA_DOCKER_IMAGE');
    const commitOverride = commit && commit !== '' ? commit : process.env.KIBANA_MKI_IMAGE_COMMIT;

    if (kibanaImageOverride) {
      this.log.info(`Overriding Kibana image with KIBANA_DOCKER_IMAGE: ${kibanaImageOverride}`);
      overrides.kibana = { docker_image: kibanaImageOverride };
    } else if (commitOverride) {
      const shortCommit = commitOverride.substring(0, 12);
      const kibanaImageFromCommit = `docker.elastic.co/kibana-ci/kibana-serverless:git-${shortCommit}`;
      this.log.info(`Kibana Image Commit under test: ${process.env.KIBANA_MKI_IMAGE_COMMIT}!`);
      this.log.info(`Overriding Kibana image in the MKI with ${kibanaImageFromCommit}`);
      overrides.kibana = { docker_image: kibanaImageFromCommit };
    }

    // ELASTICSEARCH_DOCKER_IMAGE is a fully qualified image tag, applied independently of the Kibana image.
    const elasticsearchImageOverride = getImageFromEnv('ELASTICSEARCH_DOCKER_IMAGE');

    if (elasticsearchImageOverride) {
      this.log.info(
        `Overriding Elasticsearch image with ELASTICSEARCH_DOCKER_IMAGE: ${elasticsearchImageOverride}`
      );
      overrides.elasticsearch = { docker_image: elasticsearchImageOverride };
    }

    return Object.keys(overrides).length > 0 ? overrides : undefined;
  }

  // Method to invoke the create project API for serverless.
  async createSecurityProject(
    projectName: string,
    productTypes?: ProductType[],
    commit?: string
  ): Promise<Project | undefined> {
    throw new Error(this.DEFAULT_ERROR_MSG);
  }

  async deleteSecurityProject(projectId: string, projectName: string): Promise<void> {
    throw new Error(this.DEFAULT_ERROR_MSG);
  }

  resetCredentials(projectId: string): Promise<Credentials | undefined> {
    throw new Error(this.DEFAULT_ERROR_MSG);
  }

  waitForProjectInitialized(projectId: string): Promise<void> {
    throw new Error(this.DEFAULT_ERROR_MSG);
  }
}

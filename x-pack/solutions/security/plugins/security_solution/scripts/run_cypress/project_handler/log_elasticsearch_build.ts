/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { timeoutSignal } from '@kbn/std';
import type { ToolingLog } from '@kbn/tooling-log';
import { isBlockingQualityGate } from './project_handler';

export const logElasticsearchBuildForOverride = async (
  esUrl: string,
  auth: string,
  projectId: string,
  log: Pick<ToolingLog, 'info' | 'warning'>
): Promise<void> => {
  const requestedImage = process.env.ELASTICSEARCH_DOCKER_IMAGE;
  if (!requestedImage || isBlockingQualityGate()) {
    return;
  }

  // The serverless root endpoint hides the build hash. QAF reads it from X-Pack info.
  const deadline = timeoutSignal(5000);
  try {
    const response = await fetch(`${esUrl}/_xpack`, {
      headers: { Authorization: `Basic ${auth}` },
      signal: deadline,
    });
    if (response.ok) {
      const { build } = (await response.json()) as { build?: { hash?: string } };
      const hash = build?.hash;
      if (typeof hash === 'string' && /^[a-f0-9]{12,64}$/i.test(hash)) {
        log.info(
          `${projectId}: Running Elasticsearch build: ${hash} (requested image: ${requestedImage}).`
        );
        return;
      }
    }
  } catch {
    // Read-back is diagnostic and must not prevent the suite from running.
  } finally {
    deadline.dispose();
  }

  log.warning(`${projectId}: Could not read the running Elasticsearch build hash.`);
};

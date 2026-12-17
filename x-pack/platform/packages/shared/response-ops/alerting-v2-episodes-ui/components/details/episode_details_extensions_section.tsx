/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useSyncExternalStore } from 'react';
import { EuiErrorBoundary } from '@elastic/eui';
import type { RuleResponse } from '@kbn/alerting-v2-schemas';
import {
  getEpisodeDetailsExtensions,
  subscribeEpisodeDetailsExtensions,
  type EpisodeDetailsExtension,
} from '../../episode_details_extensions';
import type { AlertEpisode } from '../../queries/episodes_query';

export interface AlertEpisodeDetailsExtensionsSectionProps {
  episode: AlertEpisode;
  rule: RuleResponse;
  compressed?: boolean;
}

const matchesExtension = (
  extension: EpisodeDetailsExtension,
  episode: AlertEpisode,
  rule: RuleResponse
): boolean => {
  if (
    extension.artifactType &&
    !rule.artifacts?.some((artifact) => artifact.type === extension.artifactType)
  ) {
    return false;
  }
  if (extension.isApplicable && !extension.isApplicable({ episode, rule })) {
    return false;
  }
  return true;
};

/**
 * Renders every registered solution extension that matches the current episode
 * and rule, each isolated in an error boundary.
 */
export const AlertEpisodeDetailsExtensionsSection = ({
  episode,
  rule,
  compressed,
}: AlertEpisodeDetailsExtensionsSectionProps) => {
  const registered = useSyncExternalStore(
    subscribeEpisodeDetailsExtensions,
    getEpisodeDetailsExtensions
  );
  const matching = registered.filter((extension) => matchesExtension(extension, episode, rule));

  if (matching.length === 0) {
    return null;
  }

  return (
    <>
      {matching.map((extension) => {
        const ExtensionComponent = extension.render;
        return (
          <EuiErrorBoundary key={extension.id}>
            <ExtensionComponent episode={episode} rule={rule} compressed={compressed} />
          </EuiErrorBoundary>
        );
      })}
    </>
  );
};

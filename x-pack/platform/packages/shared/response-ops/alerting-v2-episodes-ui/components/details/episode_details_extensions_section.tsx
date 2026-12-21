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

const matchesArtifactType = (extension: EpisodeDetailsExtension, rule: RuleResponse): boolean =>
  !extension.artifactType ||
  Boolean(rule.artifacts?.some((artifact) => artifact.type === extension.artifactType));

const ExtensionItem = ({
  extension,
  episode,
  rule,
  compressed,
}: {
  extension: EpisodeDetailsExtension;
  episode: AlertEpisode;
  rule: RuleResponse;
  compressed?: boolean;
}) => {
  if (extension.isApplicable && !extension.isApplicable({ episode, rule })) {
    return null;
  }
  const ExtensionComponent = extension.render;
  return <ExtensionComponent episode={episode} rule={rule} compressed={compressed} />;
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
  const candidates = registered.filter((extension) => matchesArtifactType(extension, rule));

  if (candidates.length === 0) {
    return null;
  }

  return (
    <>
      {candidates.map((extension) => (
        <EuiErrorBoundary key={`${extension.id}:${episode['episode.id']}`}>
          <ExtensionItem
            extension={extension}
            episode={episode}
            rule={rule}
            compressed={compressed}
          />
        </EuiErrorBoundary>
      ))}
    </>
  );
};

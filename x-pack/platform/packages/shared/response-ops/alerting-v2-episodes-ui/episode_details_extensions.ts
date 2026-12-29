/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentType } from 'react';
import type { RuleResponse } from '@kbn/alerting-v2-schemas';
import type { AlertEpisode } from './queries/episodes_query';

export interface EpisodeDetailsExtensionProps {
  episode: AlertEpisode;
  rule: RuleResponse;
  /** True in narrow hosts such as the alert details flyout. */
  compressed?: boolean;
}

export interface EpisodeDetailsExtension {
  /** Unique identifier for the extension. */
  id: string;
  /** When set, renders only when the episode's rule carries an artifact of this type. */
  artifactType?: string;
  /** Optional predicate for matching episodes or rules beyond artifact type. */
  isApplicable?: (args: { episode: AlertEpisode; rule: RuleResponse }) => boolean;
  /** Renders solution-specific investigation context (links, sample data, etc.). */
  render: ComponentType<EpisodeDetailsExtensionProps>;
}

let extensions: readonly EpisodeDetailsExtension[] = [];
const listeners = new Set<() => void>();

const notify = (): void => {
  for (const listener of listeners) {
    listener();
  }
};

/**
 * Registers a solution-provided panel for the alert details flyout and page.
 * Returns an unregister callback.
 */
export const registerEpisodeDetailsExtension = (
  extension: EpisodeDetailsExtension
): (() => void) => {
  const id = extension.id.trim();
  if (!id) {
    throw new Error('Episode details extension id must be a non-empty string');
  }
  if (extensions.some((existing) => existing.id === id)) {
    throw new Error(`Episode details extension "${id}" is already registered`);
  }
  const normalized: EpisodeDetailsExtension =
    id === extension.id ? extension : { ...extension, id };
  extensions = [...extensions, normalized];
  notify();

  return () => {
    const next = extensions.filter((existing) => existing.id !== id);
    if (next.length !== extensions.length) {
      extensions = next;
      notify();
    }
  };
};

export const getEpisodeDetailsExtensions = (): readonly EpisodeDetailsExtension[] => extensions;

export const subscribeEpisodeDetailsExtensions = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

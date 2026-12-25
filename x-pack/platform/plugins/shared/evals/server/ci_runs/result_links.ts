/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CiRunResultLink } from '../../common/ci_runs/ci_runs';

/** Annotation context `report_experiment_links.ts` uses for a suite's experiment links. */
const EXPERIMENTS_CONTEXT_PREFIX = 'kbn-evals-experiments-';
const EXPERIMENT_PATH = '/app/management/ai/evals/experiments/';

export interface BuildkiteAnnotation {
  context?: string;
  body_html?: string;
}

const decodeEntities = (value: string): string =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

const firstMatch = (pattern: RegExp, text: string): string | undefined => {
  const match = pattern.exec(text);
  return match ? decodeEntities(match[1].trim()) : undefined;
};

/** Only links to an Evals experiment page over HTTPS are kept; anything else is dropped. */
const toSafeExperimentUrl = (href: string): string | undefined => {
  try {
    const url = new URL(href);
    return url.protocol === 'https:' && url.pathname.includes(EXPERIMENT_PATH)
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Extracts the experiment links each suite step posts as a build annotation. These point at the
 * Kibana that received the scores, which may not be the one showing the run. The HTML is only
 * read for its links and labels, never rendered.
 */
export const parseResultLinks = (annotations: BuildkiteAnnotation[]): CiRunResultLink[] =>
  annotations
    .filter(({ context }) => context?.startsWith(EXPERIMENTS_CONTEXT_PREFIX))
    .flatMap(({ context = '', body_html: bodyHtml = '' }) => {
      const contextSuiteId = context.slice(EXPERIMENTS_CONTEXT_PREFIX.length);
      return bodyHtml.split(/<li[\s>]/).flatMap((item): CiRunResultLink[] => {
        const href = firstMatch(/<a [^>]*href="([^"]+)"/, item);
        const url = href ? toSafeExperimentUrl(href) : undefined;
        if (!url) {
          return [];
        }
        const model = firstMatch(/model <code>([^<]+)<\/code>/, item);
        const shardId = firstMatch(/shard <code>([^<]+)<\/code>/, item);
        return [
          {
            suite_id: firstMatch(/<strong>([^<]+)<\/strong>/, item) ?? contextSuiteId,
            ...(model ? { model } : {}),
            ...(shardId ? { shard_id: shardId } : {}),
            url,
          },
        ];
      });
    });

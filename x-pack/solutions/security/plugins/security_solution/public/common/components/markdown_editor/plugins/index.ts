/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getDefaultEuiMarkdownParsingPlugins,
  getDefaultEuiMarkdownProcessingPlugins,
  getDefaultEuiMarkdownUiPlugins,
} from '@elastic/eui';
import { markdownAutoDirectionPlugin } from '@kbn/cases-components';
import * as timelineMarkdownPlugin from './timeline';
import * as osqueryMarkdownPlugin from './osquery';
import * as insightMarkdownPlugin from './insight';

export const nonStatefulUiPlugins: ReturnType<typeof getDefaultEuiMarkdownUiPlugins> =
  getDefaultEuiMarkdownUiPlugins();
export const parsingPlugins: ReturnType<typeof getDefaultEuiMarkdownParsingPlugins> =
  getDefaultEuiMarkdownParsingPlugins();
export const processingPlugins: ReturnType<typeof getDefaultEuiMarkdownProcessingPlugins> =
  getDefaultEuiMarkdownProcessingPlugins();

export const platinumOnlyPluginTokens = [insightMarkdownPlugin.insightPrefix];

export const uiPlugins = ({
  insightsUpsellingMessage,
  interactionsUpsellingMessage,
  canSeeTimeline,
}: {
  insightsUpsellingMessage?: string;
  interactionsUpsellingMessage?: string;
  canSeeTimeline: boolean;
}) => {
  const currentPlugins = nonStatefulUiPlugins.map((plugin) => plugin.name);
  const insightPluginWithLicense = insightMarkdownPlugin.plugin({
    insightsUpsellingMessage,
  });
  const timelinePluginWithLicense = timelineMarkdownPlugin.plugin({
    interactionsUpsellingMessage,
    canSeeTimeline,
  });
  const osqueryPluginWithLicense = osqueryMarkdownPlugin.plugin({
    interactionsUpsellingMessage,
  });
  if (currentPlugins.includes(insightPluginWithLicense.name) === false) {
    nonStatefulUiPlugins.push(timelinePluginWithLicense);
    nonStatefulUiPlugins.push(osqueryPluginWithLicense);
    nonStatefulUiPlugins.push(insightPluginWithLicense);
  } else {
    // When called for the second time we need to update insightMarkdownPlugin
    const index = nonStatefulUiPlugins.findIndex(
      (plugin) => plugin.name === insightPluginWithLicense.name
    );
    nonStatefulUiPlugins[index] = insightPluginWithLicense;
  }

  return nonStatefulUiPlugins;
};

parsingPlugins.push(insightMarkdownPlugin.parser);
parsingPlugins.push(timelineMarkdownPlugin.parser);
parsingPlugins.push(osqueryMarkdownPlugin.parser);
parsingPlugins.push(markdownAutoDirectionPlugin);

// This line of code is TS-compatible and it will break if [1][1] change in the future.
processingPlugins[1][1].components.insight = insightMarkdownPlugin.renderer;
processingPlugins[1][1].components.timeline = timelineMarkdownPlugin.renderer;
processingPlugins[1][1].components.osquery = osqueryMarkdownPlugin.renderer;

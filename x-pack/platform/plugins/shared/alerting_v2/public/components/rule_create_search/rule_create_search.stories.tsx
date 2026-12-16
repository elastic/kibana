/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { action } from '@storybook/addon-actions';
import { RuleCreateSearch } from './rule_create_search';
import type {
  RuleCreateSearchItem,
  RuleCreateSearchSectionId,
  RuleCreateSearchSectionResult,
  RuleCreateSearchSections,
} from './types';

type SectionState = 'results' | 'loading' | 'error' | 'missing';

interface RuleCreateSearchStoryProps {
  universal: SectionState;
  templates: SectionState;
  classic: SectionState;
  canSendToAgent: boolean;
  /** Adds classic rule types the license does not enable, listed last as disabled items. */
  includeUnlicensedClassic: boolean;
}

const createItem = (
  id: string,
  title: string,
  description: string,
  iconType?: string
): RuleCreateSearchItem => ({
  id,
  title,
  description,
  iconType,
  onSelect: action(`select ${id}`),
});

/**
 * Mirrors the classic search section: a rule type the license does not enable keeps matching on
 * its real description, but shows the license it requires instead and cannot be selected.
 */
const createUnlicensedItem = (
  id: string,
  title: string,
  license: string
): RuleCreateSearchItem => ({
  id,
  title,
  description: `Requires a ${license} license.`,
  isDisabled: true,
  onSelect: action(`select ${id}`),
});

const UNLICENSED_CLASSIC_ITEMS: readonly RuleCreateSearchItem[] = [
  createUnlicensedItem('slo-burn-rate', 'SLO burn rate', 'platinum'),
  createUnlicensedItem('ml-anomaly-detection', 'ML anomaly detection', 'platinum'),
];

const CATALOG: Readonly<Record<RuleCreateSearchSectionId, readonly RuleCreateSearchItem[]>> = {
  universal: [
    createItem(
      'threshold',
      'Monitor a threshold',
      'Guided builder for counts and metric thresholds',
      'puzzlePiece'
    ),
    createItem(
      'sequence',
      'Build a sequence',
      'Guided builder for an ordered sequence of events',
      'puzzlePiece'
    ),
    createItem('esql', 'Write ES|QL query', 'Write your own ES|QL query', 'code'),
  ],
  'universal.templates': [
    createItem(
      'high-cpu',
      'High CPU utilization',
      'Alert when host or container CPU stays above a threshold.'
    ),
    createItem(
      'error-rate',
      'High error rate',
      'Alert when the share of error logs exceeds a threshold.'
    ),
  ],
  classic: [
    createItem(
      'custom-threshold',
      'Custom threshold',
      'Alert when any Observability data type reaches or exceeds a given value.'
    ),
    createItem(
      'degraded-docs',
      'Degraded docs',
      'Alert when degraded docs percentage exceeds a threshold.'
    ),
    createItem(
      'es-query',
      'Elasticsearch query',
      'Alert when matches are found during the latest query run.'
    ),
  ],
};

const matches = (item: RuleCreateSearchItem, query: string) =>
  `${item.title} ${item.description ?? ''}`.toLowerCase().includes(query.toLowerCase());

const getItems = (
  sectionId: RuleCreateSearchSectionId,
  query: string,
  includeUnlicensedClassic: boolean
): RuleCreateSearchItem[] => {
  const items =
    sectionId === 'classic' && includeUnlicensedClassic
      ? [...CATALOG.classic, ...UNLICENSED_CLASSIC_ITEMS]
      : CATALOG[sectionId];
  return items.filter((item) => matches(item, query));
};

const getSection = (
  sectionId: RuleCreateSearchSectionId,
  state: SectionState,
  query: string,
  includeUnlicensedClassic: boolean
): RuleCreateSearchSectionResult | undefined => {
  switch (state) {
    case 'missing':
      return undefined;
    case 'loading':
      return { items: [], isLoading: true };
    case 'error':
      return { items: [], isLoading: false, error: new Error('Request failed') };
    case 'results':
      return {
        items: getItems(sectionId, query, includeUnlicensedClassic),
        isLoading: false,
        headerAction:
          sectionId === 'classic'
            ? { label: 'Browse all', onClick: action('browse all classic') }
            : undefined,
      };
  }
};

const RuleCreateSearchStory = ({
  universal,
  templates,
  classic,
  canSendToAgent,
  includeUnlicensedClassic,
}: RuleCreateSearchStoryProps) => {
  const [query, setQuery] = useState('');

  const sections: RuleCreateSearchSections = {
    universal: getSection('universal', universal, query, includeUnlicensedClassic),
    'universal.templates': getSection(
      'universal.templates',
      templates,
      query,
      includeUnlicensedClassic
    ),
    classic: getSection('classic', classic, query, includeUnlicensedClassic),
  };

  return (
    <div style={{ maxWidth: 600 }}>
      <RuleCreateSearch
        sections={sections}
        onQueryChange={setQuery}
        onSendToAgent={canSendToAgent ? action('send to agent') : undefined}
      />
    </div>
  );
};

const SECTION_STATES: SectionState[] = ['results', 'loading', 'error', 'missing'];

const meta: Meta<typeof RuleCreateSearchStory> = {
  title: 'Alerting V2/Create Rule/Search',
  component: RuleCreateSearchStory,
  parameters: {
    layout: 'padded',
    docs: {
      description: {
        component: 'Type in the input (e.g. "threshold") to open the dropdown.',
      },
    },
  },
  argTypes: {
    universal: { control: 'radio', options: SECTION_STATES },
    templates: { control: 'radio', options: SECTION_STATES },
    classic: { control: 'radio', options: SECTION_STATES },
  },
  args: {
    universal: 'results',
    templates: 'results',
    classic: 'results',
    canSendToAgent: true,
    includeUnlicensedClassic: false,
  },
};

export default meta;

type Story = StoryObj<typeof RuleCreateSearchStory>;

export const Default: Story = {};

export const Loading: Story = {
  args: { templates: 'loading', classic: 'loading' },
};

export const FailingSection: Story = {
  args: { templates: 'error' },
};

export const NoResults: Story = {
  args: { universal: 'missing', templates: 'missing', classic: 'missing' },
};

export const WithoutAgentPrivilege: Story = {
  args: { canSendToAgent: false },
};

export const WithUnlicensedClassicRuleTypes: Story = {
  args: { includeUnlicensedClassic: true },
  parameters: {
    docs: {
      description: {
        story:
          'Type "a": the classic rule types the license does not enable are listed last, disabled, with the license they require.',
      },
    },
  },
};

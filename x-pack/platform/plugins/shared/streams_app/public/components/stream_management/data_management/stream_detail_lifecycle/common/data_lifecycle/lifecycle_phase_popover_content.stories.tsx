/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Meta, StoryObj } from '@storybook/react';
import { action } from '@storybook/addon-actions';
import React from 'react';
import { EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { LifecycleTimelineTrack, usePhaseColors } from '@kbn/data-lifecycle-phases';
import type { FrozenPhaseCallouts } from './data_lifecycle_summary';
import type { LifecyclePhase } from './lifecycle_types';
import { useLifecyclePhaseTrackItems } from './lifecycle_timeline_model';

interface PhaseBarProps {
  phase: LifecyclePhase;
  frozenPhaseCallouts?: FrozenPhaseCallouts;
}

const PhaseBar = ({ phase, frozenPhaseCallouts }: PhaseBarProps) => {
  const items = useLifecyclePhaseTrackItems({
    phases: [phase],
    phaseColumnSpans: [1],
    showPhaseActions: true,
    onEditPhase: action('onEditPhase'),
    onRemovePhase: action('onRemovePhase'),
    canManageLifecycle: true,
    frozenPhaseCallouts,
  });

  return (
    <EuiFlexGroup justifyContent="center" alignItems="center" css={{ minHeight: 240 }}>
      <EuiFlexItem grow={false} css={{ width: 520 }}>
        <LifecycleTimelineTrack
          items={items}
          grid={{ gridTemplateColumns: '1fr' }}
          aria-label={phase.label}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

const meta: Meta<typeof PhaseBar> = {
  component: PhaseBar,
  title: 'streams/LifecyclePhasePopoverContent',
};

export default meta;
type Story = StoryObj<typeof PhaseBar>;

const DESCRIPTIONS = {
  hot: 'Use for frequently searched, actively updated data optimized for indexing and search performance.',
  warm: 'Use for data that is searched occasionally but rarely updated, optimized for search over indexing.',
  cold: 'Use for infrequently searched, read-only data where cost savings are prioritized over performance.',
  delete: 'Use to delete your data once it has reached a specified age.',
};

type StandardPhase = Exclude<LifecyclePhase, { isDelete: true }>;

const usePhase = (
  name: 'hot' | 'warm' | 'cold' | 'frozen',
  overrides: Partial<StandardPhase>
): StandardPhase => {
  const colors = usePhaseColors();
  return {
    name,
    label: name,
    color: colors[name],
    grow: true,
    description: DESCRIPTIONS[name === 'frozen' ? 'cold' : name],
    ...overrides,
  };
};

const FrozenBar = ({ frozenPhaseCallouts }: { frozenPhaseCallouts?: FrozenPhaseCallouts }) => {
  const phase = usePhase('frozen', {
    min_age: '40d',
    sizeInBytes: 75_100_000_000,
    docsCount: 1_651_698,
    isReadOnly: false,
    searchableSnapshot: 'found-snapshots',
  });
  return <PhaseBar phase={phase} frozenPhaseCallouts={frozenPhaseCallouts} />;
};

export const HotPhase: Story = {
  render: () => {
    const Component = () => (
      <PhaseBar
        phase={usePhase('hot', {
          min_age: '0d',
          sizeInBytes: 9_800_000_000,
          docsCount: 983_112,
          isReadOnly: false,
        })}
      />
    );
    return <Component />;
  },
};

export const WarmPhase: Story = {
  render: () => {
    const Component = () => (
      <PhaseBar
        phase={usePhase('warm', {
          min_age: '30d',
          sizeInBytes: 35_100_000_000,
          docsCount: 825_123,
          isReadOnly: false,
        })}
      />
    );
    return <Component />;
  },
};

export const ColdPhase: Story = {
  render: () => {
    const Component = () => (
      <PhaseBar
        phase={usePhase('cold', {
          min_age: '30d',
          sizeInBytes: 75_100_000_000,
          docsCount: 1_651_698,
          isReadOnly: true,
          searchableSnapshot: 'found-snapshots',
        })}
      />
    );
    return <Component />;
  },
};

export const FrozenPhase: Story = {
  render: () => <FrozenBar />,
};

export const FrozenPhaseEnterpriseCallout: Story = {
  render: () => (
    <FrozenBar
      frozenPhaseCallouts={{
        showEnterpriseCallout: true,
        onUpgradeEnterprise: action('onUpgradeEnterprise'),
      }}
    />
  ),
};

export const FrozenPhaseDefaultRepositoryCallout: Story = {
  render: () => (
    <FrozenBar
      frozenPhaseCallouts={{
        showDefaultRepositoryCallout: true,
        createDefaultRepositoryHref: '#create-repository',
        onRefreshDefaultRepository: action('onRefreshDefaultRepository'),
        isRefreshingDefaultRepository: false,
      }}
    />
  ),
};

export const DeletePhase: Story = {
  render: () => (
    <PhaseBar
      phase={{
        name: 'delete',
        label: 'delete',
        color: '#000000',
        grow: false,
        isDelete: true,
        description: DESCRIPTIONS.delete,
        min_age: '60d',
      }}
    />
  ),
};

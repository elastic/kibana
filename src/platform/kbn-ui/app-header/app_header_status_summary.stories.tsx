/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { userEvent, within } from '@storybook/test';
import { css } from '@emotion/react';
import { EuiPageTemplate } from '@elastic/eui';
import { APP_MAIN_SCROLL_CONTAINER_ID } from '@kbn/ui-chrome-layout';
import type { AppHeaderStatusSummary } from './src';
import { AppHeaderView } from './src';

interface AppHeaderStatusSummaryStoryProps {
  title: string;
  statusSummary: AppHeaderStatusSummary;
  /**
   * Width of the simulated application area. The header reads its breakpoint from the element
   * with `APP_MAIN_SCROLL_CONTAINER_ID`, so this drives the responsive layout regardless of the
   * Storybook viewport.
   */
  applicationWidth?: number;
}

const HeaderWithStatusSummary = ({
  title,
  statusSummary,
  applicationWidth,
}: AppHeaderStatusSummaryStoryProps) => {
  const header = <AppHeaderView title={title} statusSummary={statusSummary} sticky={false} />;

  if (applicationWidth === undefined) {
    return header;
  }

  return (
    <div
      id={APP_MAIN_SCROLL_CONTAINER_ID}
      css={css`
        width: ${applicationWidth}px;
      `}
    >
      {header}
    </div>
  );
};

// Storybook's Testing Library queries `data-testid`, so find the trigger by its accessible name.
const getStatusSummaryTrigger = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('button', { name: /^Total / });

const openStatusSummary = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  await userEvent.click(getStatusSummaryTrigger(canvasElement));
};

const focusStatusSummaryTrigger = ({ canvasElement }: { canvasElement: HTMLElement }) => {
  getStatusSummaryTrigger(canvasElement).focus();
};

const AGENT_STATUS: AppHeaderStatusSummary = {
  total: 220,
  popoverTitle: 'Agent status',
  statuses: [
    { label: 'Healthy', count: 200, color: 'success' },
    { label: 'Unhealthy', count: 3, color: 'warning' },
    { label: 'Uninstalled', count: 5, color: 'danger' },
    { label: 'Offline', count: 5, color: 'unknown' },
    { label: 'Updating', count: 10, color: 'neutral' },
    { label: 'Orphaned', count: 2, color: 'risk' },
  ],
};

const meta: Meta<AppHeaderStatusSummaryStoryProps> = {
  title: 'App Header Status Summary',
  component: HeaderWithStatusSummary,
  decorators: [
    (Story) => (
      <EuiPageTemplate minHeight={0}>
        <Story />
      </EuiPageTemplate>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'Clickable total with a status breakdown below the page title. ' +
          'The first three statuses render inline; the popover lists all of them.',
      },
    },
  },
};

export default meta;

type Story = StoryObj<AppHeaderStatusSummaryStoryProps>;

export const Default: Story = {
  tags: ['embeddable'],
  parameters: { embeddable: { height: 88 } },
  args: {
    title: 'Agent policy 1',
    statusSummary: AGENT_STATUS,
  },
};

export const Open: Story = {
  name: 'Open',
  args: Default.args,
  play: openStatusSummary,
};

export const FocusedTrigger: Story = {
  name: 'Hover/focus',
  args: Default.args,
  parameters: {
    docs: {
      description: {
        story:
          'The trigger is focused; hover it to see the underline. Hover never opens the popover.',
      },
    },
  },
  play: focusStatusSummaryTrigger,
};

export const FewerThanThree: Story = {
  name: 'Fewer than 3 statuses',
  args: {
    title: 'Agent policy 1',
    statusSummary: {
      total: 203,
      popoverTitle: 'Agent status',
      statuses: [
        { label: 'Healthy', count: 200, color: 'success' },
        { label: 'Unhealthy', count: 3, color: 'warning' },
      ],
    },
  },
};

export const ExactlyThree: Story = {
  name: 'Exactly 3 statuses',
  args: {
    title: 'Agent policy 1',
    statusSummary: {
      total: 208,
      popoverTitle: 'Agent status',
      statuses: AGENT_STATUS.statuses.slice(0, 3),
    },
  },
};

export const ZeroCount: Story = {
  name: 'Zero count',
  args: {
    title: 'Agent policy 1',
    statusSummary: {
      total: 200,
      popoverTitle: 'Agent status',
      statuses: [
        { label: 'Healthy', count: 200, color: 'success' },
        { label: 'Unhealthy', count: 0, color: 'warning' },
        { label: 'Uninstalled', count: 0, color: 'danger' },
      ],
    },
  },
};

export const LongLabels: Story = {
  name: 'Long labels',
  args: {
    title: 'Agent policy 1',
    statusSummary: {
      total: 12345,
      popoverTitle: 'Elastic Agent enrollment and upgrade status',
      statuses: [
        { label: 'Healthy and reporting on schedule', count: 10234, color: 'success' },
        { label: 'Unhealthy with degraded integrations', count: 1203, color: 'warning' },
        { label: 'Uninstalled from the host machine', count: 508, color: 'danger' },
        { label: 'Offline for more than seven days', count: 400, color: 'unknown' },
      ],
    },
  },
  play: openStatusSummary,
};

export const SmallBreakpoint: Story = {
  name: 'Small breakpoint',
  args: {
    ...Default.args,
    applicationWidth: 400,
  },
  parameters: {
    docs: {
      description: {
        story:
          'At the `xs` application breakpoint only the total stays; the popover still lists every status.',
      },
    },
  },
};

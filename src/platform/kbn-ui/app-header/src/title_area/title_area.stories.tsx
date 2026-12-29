/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { action } from '@storybook/addon-actions';
import { css } from '@emotion/react';
import { EuiPageTemplate } from '@elastic/eui';
import { AppHeaderView } from '../app_header';

interface AppHeaderEditableTitleStoryProps {
  initialTitle: string;
  minimumLength: number;
  width?: number;
  placeholder?: string;
  /** Render a plain, non-editable string title instead of an editable one. */
  readOnly?: boolean;
  /** Delay `onSave` so the inline saving spinner is exercised. */
  asyncSave?: boolean;
}

// Single source of truth: every story renders the title inside the full app header
// (back navigation, badges, metadata, favorite) so its alignment and spacing are shown
// in the context it actually ships in. Args toggle the title's state.
const HeaderWithTitle = ({
  initialTitle,
  minimumLength,
  width,
  placeholder,
  readOnly,
  asyncSave,
}: AppHeaderEditableTitleStoryProps) => {
  const [title, setTitle] = useState(initialTitle);

  const editableTitle = {
    text: title,
    placeholder,
    onSave: async (nextTitle: string) => {
      if (asyncSave) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }

      if (nextTitle.length < minimumLength) {
        return `Use at least ${minimumLength} characters.`;
      }

      action('title-saved')(nextTitle);
      setTitle(nextTitle);
    },
  };

  return (
    <div
      css={css`
        width: 100%;
        max-width: ${width ? `${width}px` : '100%'};
      `}
    >
      <AppHeaderView
        title={readOnly ? title : editableTitle}
        back={{ href: '/app/management', label: 'Stack Management' }}
        badges={[
          { label: 'Beta', color: 'accent' },
          { label: 'Managed', color: 'primary' },
        ]}
        metadata={[
          { type: 'text', label: 'Created by: analyst' },
          { type: 'button', label: 'Updated 2 minutes ago', onClick: action('metadata-clicked') },
        ]}
        favorite={{
          status: 'unfavorited',
          onToggle: action('favorite'),
        }}
        sticky={false}
      />
    </div>
  );
};

const meta: Meta<AppHeaderEditableTitleStoryProps> = {
  title: 'App Header Editable Title',
  component: HeaderWithTitle,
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
          'Editable app header title shown in the full header context. Click the title to ' +
          'edit; Enter or blur saves, and Escape cancels.',
      },
    },
  },
  args: {
    minimumLength: 4,
    width: 720,
  },
};

export default meta;

type Story = StoryObj<AppHeaderEditableTitleStoryProps>;

export const Default: Story = {
  tags: ['embeddable'],
  parameters: { embeddable: { height: 64 } },
  args: {
    initialTitle: 'System Shells via Services',
  },
};

export const Truncated: Story = {
  args: {
    initialTitle: 'System Shells via Services with a long saved object title',
    width: 420,
  },
};

export const Placeholder: Story = {
  args: {
    initialTitle: '',
    placeholder: 'Untitled dashboard',
  },
};

export const SavingAndError: Story = {
  name: 'Saving and error (async)',
  args: {
    initialTitle: 'System Shells via Services',
    asyncSave: true,
  },
};

export const ReadOnly: Story = {
  name: 'Read-only (string title)',
  args: {
    initialTitle: 'System Shells via Services',
    readOnly: true,
  },
};

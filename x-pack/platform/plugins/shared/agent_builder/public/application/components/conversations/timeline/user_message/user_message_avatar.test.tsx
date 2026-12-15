/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import { UserMessageAvatar } from './user_message_avatar';

describe('UserMessageAvatar', () => {
  const profile: UserProfileWithAvatar = {
    uid: 'user-1',
    enabled: true,
    user: {
      username: 'alice',
      full_name: 'Alice Example',
    },
    data: {
      avatar: {
        initials: 'AE',
        color: '#f4d9ff',
      },
    },
  };

  it('renders the initials of a profile, labelled with the name and without a tooltip', () => {
    render(<UserMessageAvatar profile={profile} name="Alice Example" />);

    const avatar = screen.getByRole('img', { name: 'Alice Example' });
    expect(avatar).toHaveTextContent('AE');
    expect(avatar).not.toHaveAttribute('title');
  });

  it('renders the picture of a profile that has one', () => {
    render(
      <UserMessageAvatar
        profile={{
          ...profile,
          data: { avatar: { imageUrl: 'data:image/png;base64,AAAA' } },
        }}
      />
    );

    expect(screen.getByRole('img', { name: 'Alice Example' })).toHaveStyle({
      backgroundImage: 'url(data:image/png;base64,AAAA)',
    });
  });

  it('renders an avatar from the author name when no profile is available', () => {
    render(<UserMessageAvatar name="Jane Doe" />);

    expect(screen.getByRole('img', { name: 'Jane Doe' })).toHaveTextContent('JD');
  });

  it('renders nothing when the author is unknown', () => {
    const { container } = render(<UserMessageAvatar />);

    expect(container).toBeEmptyDOMElement();
  });
});

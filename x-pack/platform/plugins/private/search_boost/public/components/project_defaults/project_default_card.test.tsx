/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LABELED_PROFILE_NAME } from '../../../common/profiles';
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { ProjectDefaultCardProps } from './project_default_card';
import { ProjectDefaultCard } from './project_default_card';

const defaultProps: ProjectDefaultCardProps = {
  type: 'indices',
  ruleName: 'default_indices',
  profile: { name: LABELED_PROFILE_NAME.defaultIndices, is_builtin: true },
  matches: [{ name: 'products' }, { name: 'users' }],
  canEdit: true,
  onEdit: jest.fn(),
  getProfileLinkProps: () => ({ href: '#', onClick: jest.fn() }),
};

describe('ProjectDefaultCard', () => {
  it('shows the managed profile label, description, and count', () => {
    render(<ProjectDefaultCard {...defaultProps} />);

    expect(screen.getByTestId('searchBoostProjectDefaultValue-indices')).toHaveTextContent(
      'Performant'
    );
    expect(
      screen.getByText(
        'Consistently low latency for steady query loads, at a predictable cost. Resources stay fixed when load spikes.'
      )
    ).toBeInTheDocument();
    expect(screen.getByTestId('searchBoostProjectDefaultCount-indices')).toHaveTextContent(
      '2 indices'
    );
  });

  it('counts only the matches the rule applies to, leaving out outranked ones', () => {
    render(
      <ProjectDefaultCard
        {...defaultProps}
        matches={[
          { name: 'products' },
          { name: 'users' },
          { name: 'archive', outrankedByRuleName: 'Product catalog' },
        ]}
      />
    );

    expect(
      screen.getByRole('button', { name: '2 indices. Show what the default for indices matches' })
    ).toBeInTheDocument();
  });

  it('shows the name and the converted description for a converted profile', () => {
    render(
      <ProjectDefaultCard
        {...defaultProps}
        profile={{ name: '_converted_indices', is_builtin: true }}
      />
    );

    expect(screen.getByTestId('searchBoostProjectDefaultValue-indices')).toHaveTextContent(
      '_converted_indices'
    );
    expect(
      screen.getByText('This custom profile was converted from its previous Search Power settings.')
    ).toBeInTheDocument();
    expect(screen.queryByText('Using a selected custom boost profile.')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('searchBoostProjectDefaultProfileLink-indices')
    ).not.toBeInTheDocument();
  });

  it('shows Edit when canEdit is true and calls onEdit', async () => {
    const user = userEvent.setup();
    const onEdit = jest.fn();
    render(<ProjectDefaultCard {...defaultProps} onEdit={onEdit} />);

    await user.click(screen.getByTestId('searchBoostEditProjectDefault-indices'));

    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it('hides Edit when canEdit is false', () => {
    render(<ProjectDefaultCard {...defaultProps} canEdit={false} />);

    expect(screen.queryByTestId('searchBoostEditProjectDefault-indices')).not.toBeInTheDocument();
  });

  it('hides Edit when onEdit is omitted', () => {
    render(<ProjectDefaultCard {...defaultProps} onEdit={undefined} />);

    expect(screen.queryByTestId('searchBoostEditProjectDefault-indices')).not.toBeInTheDocument();
  });

  it('shows a custom profile name, description, and a link to the profile', async () => {
    const user = userEvent.setup();
    const onClick = jest.fn();
    const getProfileLinkProps = jest.fn((name: string) => ({
      href: `/profiles/${name}`,
      onClick,
    }));
    render(
      <ProjectDefaultCard
        {...defaultProps}
        profile={{ name: 'catalog-fast', is_builtin: false }}
        getProfileLinkProps={getProfileLinkProps}
      />
    );

    expect(screen.getByTestId('searchBoostProjectDefaultValue-indices')).toHaveTextContent(
      'catalog-fast'
    );
    expect(screen.getByText('Using a selected custom boost profile.')).toBeInTheDocument();

    const link = screen.getByRole('link', { name: 'View boost profile "catalog-fast"' });
    expect(link).toHaveAttribute('href', '/profiles/catalog-fast');
    await user.click(link);

    expect(getProfileLinkProps).toHaveBeenCalledWith('catalog-fast');
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('does not show the custom profile link when getProfileLinkProps is omitted', () => {
    render(
      <ProjectDefaultCard
        {...defaultProps}
        profile={{ name: 'catalog-fast', is_builtin: false }}
        getProfileLinkProps={undefined}
      />
    );

    expect(screen.getByTestId('searchBoostProjectDefaultValue-indices')).toHaveTextContent(
      'catalog-fast'
    );
    expect(
      screen.queryByTestId('searchBoostProjectDefaultProfileLink-indices')
    ).not.toBeInTheDocument();
  });

  it('opens the matches popover from the count badge', async () => {
    const user = userEvent.setup();
    render(<ProjectDefaultCard {...defaultProps} />);

    await user.click(screen.getByTestId('searchBoostProjectDefaultCount-indices'));

    expect(screen.getByText('Matching indices')).toBeInTheDocument();
    expect(screen.getByText('products')).toBeInTheDocument();
  });

  it.each([
    ['indices', 'About the default for indices'],
    ['data_streams', 'About the default for data streams'],
  ] as const)('exposes the about tip for %s with the expected label', (type, label) => {
    render(<ProjectDefaultCard {...defaultProps} type={type} />);

    expect(screen.getByTestId(`searchBoostProjectDefaultRuleTip-${type}`)).toHaveTextContent(label);
  });
});

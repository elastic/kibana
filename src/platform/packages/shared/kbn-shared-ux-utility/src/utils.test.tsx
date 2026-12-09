/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type { MouseEvent } from 'react';
import { getClosestLink, getLinkClickProps } from './utils';

const createBranch = (...tags: string[]): HTMLElement[] => {
  const elements: HTMLElement[] = [];
  let parent: HTMLElement | undefined;
  for (const tag of tags) {
    const element = document.createElement(tag);
    elements.push(element);
    if (parent) {
      parent.appendChild(element);
    }
    parent = element;
  }

  return elements;
};

describe('getClosestLink', () => {
  it(`returns the element itself if it's a link`, () => {
    const [target] = createBranch('A');
    expect(getClosestLink(target)).toBe(target);
  });

  it('returns the closest parent that is a link', () => {
    const [, , link, , target] = createBranch('A', 'DIV', 'A', 'DIV', 'SPAN');
    expect(getClosestLink(target)).toBe(link);
  });

  it('returns undefined if the closest link is further than the container', () => {
    const [, container, target] = createBranch('A', 'DIV', 'SPAN');
    expect(getClosestLink(target, container)).toBe(undefined);
  });
});

// fireEvent returns false when a handler prevented the default action. The href is a hash because
// jsdom does not implement any other navigation.
describe('getLinkClickProps', () => {
  const renderLink = (onClick: (event: MouseEvent<HTMLAnchorElement>) => void) => {
    render(<a {...getLinkClickProps({ href: '#/target', onClick })}>Target</a>);
    return screen.getByRole('link', { name: 'Target' });
  };

  it('runs onClick and prevents the default action on a plain left click', () => {
    const onClick = jest.fn();
    expect(fireEvent.click(renderLink(onClick))).toBe(false);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it.each(['metaKey', 'ctrlKey', 'shiftKey', 'altKey'])(
    'leaves a click with %s to the browser',
    (modifierKey) => {
      const onClick = jest.fn();
      expect(fireEvent.click(renderLink(onClick), { [modifierKey]: true })).toBe(true);
      expect(onClick).not.toHaveBeenCalled();
    }
  );

  it('does not run onClick when an element inside the link already handled the click', () => {
    const onClick = jest.fn();
    const onInnerClick = jest.fn((event: MouseEvent) => event.preventDefault());
    render(
      <a {...getLinkClickProps({ href: '#/target', onClick })}>
        Target
        <button type="button" onClick={onInnerClick}>
          Remove
        </button>
      </a>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onInnerClick).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });
});

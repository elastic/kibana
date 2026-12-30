/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SpaceAvatarTarget } from './types';
import { getGraphemes, MAX_SPACE_INITIALS } from '../../common';

export { getSpaceColor } from '@kbn/spaces-ui-utils';

/**
 * Determines the initials for the provided space.
 * If initials are present on the Space itself, then that is used.
 * Otherwise, the initials are calculated based off the words in the space name, with a max length of 2 characters.
 *
 * @param {SpaceAvatarTarget} space the space.
 */
export function getSpaceInitials(space: SpaceAvatarTarget = {}) {
  const { initials, name = '' } = space;

  if (initials) {
    return initials;
  }

  const words = name.split(' ');

  const numInitials = Math.min(MAX_SPACE_INITIALS, words.length);

  words.splice(numInitials, words.length);

  return words.map((word) => getGraphemes(word)[0] ?? '').join('');
}

/**
 * Determines the avatar image for the provided space.
 *
 * @param {SpaceAvatarTarget} space the space.
 */
export function getSpaceImageUrl(space: SpaceAvatarTarget = {}) {
  const { imageUrl } = space;

  if (imageUrl) {
    return imageUrl;
  }

  return '';
}

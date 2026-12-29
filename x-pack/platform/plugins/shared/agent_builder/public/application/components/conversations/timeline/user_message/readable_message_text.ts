/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { unescapeLinkText } from '../../conversation_input/message_editor/command_badge/command_badge_serializer';
import { isPlaceholderKind } from '../../conversation_input/message_editor/attachment_placeholder';
import {
  BADGE_LINK_PATTERN,
  COMMAND_SCHEMES,
  decodeBadgeName,
  separateAttachmentBadges,
} from './user_message_markdown_plugins';

/** The text as people read it: badge links become the names they show in the message. */
export const toReadableText = (text: string): string =>
  separateAttachmentBadges(text).replace(
    BADGE_LINK_PATTERN,
    (link, label: string, scheme: string, path: string) => {
      if (isPlaceholderKind(scheme)) return decodeBadgeName(path.split('?')[0]);
      return COMMAND_SCHEMES.has(scheme) ? unescapeLinkText(label) : link;
    }
  );

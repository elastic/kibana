/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RefObject } from 'react';
import DOMPurify from 'dompurify';
import {
  COMMAND_BADGE_ATTRIBUTE,
  COMMAND_BADGE_LABEL_ATTRIBUTE,
  COMMAND_ID_ATTRIBUTE,
  isElementCommandBadge,
} from './command_badge';
import { COMMAND_METADATA_ATTRIBUTE } from './command_badge/attributes';
import { insertAttachmentPlaceholderChip } from './attachment_placeholder';
import { attachFiles } from './attach_files';
import type { FileMimeType } from '../file_type';
import { ensureCaretTargetBeforeFirstBadge, insertNodeAtCursor } from './utils';

const NO_FILE_TYPES: readonly FileMimeType[] = [];

const stringContainsBadge = (html: string): boolean => html.includes(COMMAND_BADGE_ATTRIBUTE);

/**
 * Removes all pasted markup except the elements and attributes used by command badges.
 */
const sanitizePastedHtml = (html: string): DocumentFragment => {
  const sanitizedHtml = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ['span', 'br'],
    ALLOWED_ATTR: [
      COMMAND_BADGE_ATTRIBUTE,
      COMMAND_BADGE_LABEL_ATTRIBUTE,
      COMMAND_ID_ATTRIBUTE,
      COMMAND_METADATA_ATTRIBUTE,
      'contenteditable',
      'aria-label',
      'title',
    ],
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
  });
  return sanitizedHtml ?? document.createDocumentFragment();
};

const createTextAndBadgeFragment = (sanitizedHtml: DocumentFragment): DocumentFragment => {
  const fragment = document.createDocumentFragment();

  for (const node of Array.from(sanitizedHtml.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      fragment.appendChild(document.createTextNode(node.textContent ?? ''));
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as HTMLElement;
      if (isElementCommandBadge(element)) {
        fragment.appendChild(element.cloneNode(true));
      } else if (element.tagName === 'BR') {
        fragment.appendChild(document.createElement('br'));
      } else {
        // Strip other HTML, keep text content
        fragment.appendChild(document.createTextNode(element.textContent ?? ''));
      }
    }
  }

  return fragment;
};

export interface HandleEditorPasteOpts {
  onPasteFile?: (file: File) => string | undefined;
  onUnsupportedFile?: (file: File) => void;
  acceptedFileMimeTypes?: readonly FileMimeType[];
  editorRef: RefObject<HTMLDivElement>;
  onChange: () => void;
  onAfterInput?: () => void;
}

/** Handles the image and file branch of a paste event. Returns true if consumed. */
const handleFilePaste = (event: ClipboardEvent, opts: HandleEditorPasteOpts): boolean => {
  const { onPasteFile, onUnsupportedFile, acceptedFileMimeTypes = NO_FILE_TYPES, onChange } = opts;
  if (!onPasteFile || !event.clipboardData) return false;

  const files = Array.from(event.clipboardData.items)
    .filter((item) => item.kind === 'file')
    .flatMap((item) => item.getAsFile() ?? []);
  if (files.length === 0) return false;

  event.preventDefault();
  attachFiles({
    files,
    acceptedFileMimeTypes,
    onPasteFile,
    onUnsupportedFile,
    insertPlaceholder: (label, kind) => {
      insertAttachmentPlaceholderChip(label, kind);
      onChange();
    },
  });
  return true;
};

/**
 * Handles the command badge branch of a paste event.
 * Plain text is left to the browser, which keeps the paste in the native undo history.
 */
const handleBadgePaste = (event: ClipboardEvent, opts: HandleEditorPasteOpts): void => {
  const { editorRef, onChange } = opts;
  const htmlData = event.clipboardData?.getData('text/html');
  if (!htmlData || !stringContainsBadge(htmlData)) return;

  event.preventDefault();

  insertNodeAtCursor(createTextAndBadgeFragment(sanitizePastedHtml(htmlData)));
  if (editorRef.current) {
    ensureCaretTargetBeforeFirstBadge(editorRef.current);
  }

  onChange();
};

/**
 * Full paste handler for the message editor contentEditable.
 * Dispatches to image/file paste or command badge paste based on clipboard content.
 */
export const handleEditorPaste = (event: ClipboardEvent, opts: HandleEditorPasteOpts): void => {
  const handledAsFile = handleFilePaste(event, opts);
  if (!handledAsFile) {
    handleBadgePaste(event, opts);
  }
  opts.onAfterInput?.(); // to sync with the pills
};

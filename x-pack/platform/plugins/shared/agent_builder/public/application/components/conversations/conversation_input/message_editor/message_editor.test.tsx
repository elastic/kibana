/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useImperativeHandle } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { FileMimeType } from '../file_type';
import { MessageEditor } from './message_editor';
import { createTextFragment, NON_BREAKING_SPACE } from './utils';
import type { MessageEditorController, MessageEditorInstance } from './use_message_editor';
import { CommandId } from './command_menu';
import {
  createAttachmentPlaceholderElement,
  ATTACHMENT_PLACEHOLDER_REMOVE_ATTRIBUTE,
} from './attachment_placeholder';
import type {
  CommandMenuComponentProps,
  CommandMenuHandle,
  CommandBadgeData,
} from './command_menu';
import {
  COMMAND_BADGE_ATTRIBUTE,
  COMMAND_ID_ATTRIBUTE,
  createCommandBadgeElement,
} from './command_badge';
import { COMMAND_METADATA_ATTRIBUTE } from './command_badge/attributes';
import { serializeEditorContent } from './serialize';

jest.mock('./command_menu/cursor_rect', () => ({
  getRectAtOffset: () => ({
    left: 100,
    top: 200,
    bottom: 220,
    right: 100,
    width: 0,
    height: 20,
    x: 100,
    y: 200,
    toJSON: () => ({}),
  }),
}));

const MockMenuComponent = React.forwardRef<CommandMenuHandle, CommandMenuComponentProps>(
  (_props, _ref) => <div />
);

const mockBadgeData: CommandBadgeData = {
  commandId: CommandId.Skill,
  label: 'Summarize',
  id: 'skill-1',
  metadata: {},
};

const ClickableMenuComponent = React.forwardRef<CommandMenuHandle, CommandMenuComponentProps>(
  ({ onSelect }, _ref) => (
    <div>
      <button data-test-subj="menuOption" onClick={() => onSelect(mockBadgeData)}>
        Summarize
      </button>
    </div>
  )
);

const mockMenuHandleKeyDown = jest.fn();

const KeyboardMenuComponent = React.forwardRef<CommandMenuHandle, CommandMenuComponentProps>(
  (_props, ref) => {
    useImperativeHandle(ref, () => ({
      isKeyDownEventHandled: (event) => event.key === 'Enter',
      handleKeyDown: mockMenuHandleKeyDown,
    }));
    return <div />;
  }
);

const mockOnSubmit = jest.fn();

const createMockMessageEditor = (): {
  messageEditor: MessageEditorInstance;
  controller: MessageEditorController;
} => {
  const mockRef = { current: null } as React.RefObject<HTMLDivElement>;
  return {
    messageEditor: {
      ref: mockRef,
      onChange: jest.fn(),
      onFocus: jest.fn(),
      commandMatch: { isActive: false, activeCommand: null, hasVisibleContent: true },
      dismissActionMenu: jest.fn(),
      handleCommandSelect: jest.fn(),
      handleCommandReplaceText: jest.fn(),
      reportMenuContent: jest.fn(),
    },
    controller: {
      clear: jest.fn(),
      focus: jest.fn(),
      getContent: jest.fn(() => ''),
      setContent: jest.fn(),
      replaceText: jest.fn(),
      insertText: jest.fn(),
      insertAttachmentPlaceholder: jest.fn(),
      isEmpty: false,
      getPlaceholderNames: jest.fn(() => []),
      removePlaceholderByName: jest.fn(),
      setPlaceholderAttachmentId: jest.fn(),
    },
  };
};

describe('createTextFragment', () => {
  it('preserves line breaks as <br> elements', () => {
    const text = [
      'Create ES|QL SIEM detection rule (name, description, data sources, detection logic, severity, risk score, schedule, tags, and MITRE ATT&CK mappings) using dedicated detection rule creation tool. Always render inline the latest version of the rule attachment.',
      '',
      'You can review and edit everything before enabling the rule. ',
      'Desired behavior or activity to detect:',
      '',
      '==== YOUR DESCRIPTION HERE====',
    ].join('\n');

    const fragment = createTextFragment(text);
    const container = document.createElement('div');
    container.appendChild(fragment);

    expect(container.querySelectorAll('br').length).toBe(5);
    expect(container.textContent).toContain('Create ES|QL SIEM detection rule');
    expect(container.textContent).toContain('Always render inline the latest version');
    expect(container.textContent).toContain('You can review and edit everything');
    expect(container.textContent).toContain('Desired behavior or activity to detect:');
    expect(container.textContent).toContain('==== YOUR DESCRIPTION HERE====');
  });

  it('returns a single text node for text with no newlines', () => {
    const fragment = createTextFragment('hello world');
    const container = document.createElement('div');
    container.appendChild(fragment);

    expect(container.querySelectorAll('br').length).toBe(0);
    expect(container.textContent).toBe('hello world');
  });

  it('handles empty string', () => {
    const fragment = createTextFragment('');
    const container = document.createElement('div');
    container.appendChild(fragment);

    expect(container.querySelectorAll('br').length).toBe(0);
    expect(container.textContent).toBe('');
  });
});

describe('MessageEditor', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders correctly', () => {
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        data-test-subj="messageEditor"
      />
    );

    expect(screen.getByTestId('messageEditor')).toBeInTheDocument();
  });

  it('renders with placeholder', () => {
    const { messageEditor } = createMockMessageEditor();
    const placeholder = 'Type a message...';
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        placeholder={placeholder}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');
    expect(editor).toHaveAttribute('data-placeholder', placeholder);
  });

  it('renders as disabled', () => {
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        disabled={true}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');
    expect(editor).toHaveAttribute('contentEditable', 'false');
    expect(editor).toHaveAttribute('aria-disabled', 'true');
  });

  it('renders as a plain text editor when enabled', () => {
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        data-test-subj="messageEditor"
      />
    );

    expect(screen.getByTestId('messageEditor')).toHaveAttribute(
      'contentEditable',
      'plaintext-only'
    );
  });

  it('does not submit form during IME composition', () => {
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');

    // Start IME composition
    fireEvent.compositionStart(editor);

    // Press Enter during composition (should not submit)
    fireEvent.keyDown(editor, {
      key: 'Enter',
      shiftKey: false,
    });
    expect(mockOnSubmit).not.toHaveBeenCalled();

    // End IME composition
    fireEvent.compositionEnd(editor);

    // Press Enter after composition (should submit)
    fireEvent.keyDown(editor, {
      key: 'Enter',
      shiftKey: false,
    });
    expect(mockOnSubmit).toHaveBeenCalled();
  });

  it('allows line break with Shift+Enter', () => {
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');

    // Press Shift+Enter (should not submit)
    fireEvent.keyDown(editor, {
      key: 'Enter',
      shiftKey: true,
    });
    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it('submits form with Enter key when not composing', () => {
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');

    // Press Enter without composition
    fireEvent.keyDown(editor, {
      key: 'Enter',
      shiftKey: false,
    });
    expect(mockOnSubmit).toHaveBeenCalled();
  });

  describe('Enter with an active command', () => {
    const renderWithActiveCommand = (hasVisibleContent: boolean) => {
      const { messageEditor } = createMockMessageEditor();
      messageEditor.commandMatch = {
        isActive: true,
        activeCommand: {
          command: {
            id: CommandId.Skill,
            sequence: '/',
            name: 'Skill',
            scheme: 'skill',
            menuComponent: KeyboardMenuComponent,
          },
          commandStartOffset: 0,
          isAtStart: true,
          query: 'foo bar',
        },
        hasVisibleContent,
      };
      render(
        <MessageEditor
          messageEditor={messageEditor}
          onSubmit={mockOnSubmit}
          data-test-subj="messageEditor"
        />
      );
    };

    it('lets the visible menu handle Enter', () => {
      renderWithActiveCommand(true);

      fireEvent.keyDown(screen.getByTestId('messageEditor'), { key: 'Enter' });

      expect(mockMenuHandleKeyDown).toHaveBeenCalled();
      expect(mockOnSubmit).not.toHaveBeenCalled();
    });

    it('submits on Enter when the menu is hidden', () => {
      renderWithActiveCommand(false);

      fireEvent.keyDown(screen.getByTestId('messageEditor'), { key: 'Enter' });

      expect(mockMenuHandleKeyDown).not.toHaveBeenCalled();
      expect(mockOnSubmit).toHaveBeenCalled();
    });
  });

  it('calls dismissCommand when Escape is pressed', () => {
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');
    fireEvent.keyDown(editor, { key: 'Escape' });

    expect(messageEditor.dismissActionMenu).toHaveBeenCalled();
    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it('renders container wrapper around editor', () => {
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        data-test-subj="messageEditor"
      />
    );

    const container = screen.getByTestId('messageEditor-container');
    const editor = screen.getByTestId('messageEditor');
    expect(container).toContainElement(editor);
  });

  it('has aria-haspopup="dialog" on the editor', () => {
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        data-test-subj="messageEditor"
      />
    );

    expect(screen.getByTestId('messageEditor')).toHaveAttribute('aria-haspopup', 'dialog');
  });

  it('renders popover content when command is active', () => {
    const { messageEditor } = createMockMessageEditor();

    const { rerender } = render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        data-test-subj="messageEditor"
      />
    );

    messageEditor.commandMatch = {
      isActive: true,
      activeCommand: {
        command: {
          id: CommandId.Attachment,
          sequence: '@',
          name: 'Attachment',
          scheme: 'attachment',
          menuComponent: MockMenuComponent,
        },
        commandStartOffset: 0,
        isAtStart: true,
        query: 'test',
      },
      hasVisibleContent: true,
    };

    rerender(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        data-test-subj="messageEditor"
      />
    );

    expect(screen.getByTestId('commandMenuPopover-content')).toBeInTheDocument();
  });

  it('leaves plain text paste to the browser so it stays in the native undo history', () => {
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');
    const text = ['first line', '', 'third line'].join('\n');

    const notPrevented = fireEvent.paste(editor, {
      clipboardData: {
        getData: (type: string) => (type === 'text/plain' ? text : ''),
      },
    });

    expect(notPrevented).toBe(true);
    expect(editor.innerHTML).toBe('');
  });

  it('preserves a valid command badge when pasting HTML', () => {
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');
    const range = document.createRange();
    range.setStart(editor, 0);
    range.collapse(true);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    const badge = createCommandBadgeElement(mockBadgeData);
    badge.setAttribute('contenteditable', 'false');
    fireEvent.paste(editor, {
      clipboardData: {
        getData: (type: string) =>
          type === 'text/html' ? badge.outerHTML : '[/Summarize](skill://skill-1)',
        items: [],
      },
    });

    const pastedBadge = editor.querySelector(`[${COMMAND_BADGE_ATTRIBUTE}]`);
    expect(pastedBadge).toHaveAttribute(COMMAND_ID_ATTRIBUTE, CommandId.Skill);
    expect(JSON.parse(pastedBadge?.getAttribute(COMMAND_METADATA_ATTRIBUTE) ?? '')).toEqual({
      id: 'skill-1',
    });
    expect(pastedBadge).toHaveAttribute('contenteditable', 'false');
    expect(serializeEditorContent(editor)).toBe('[/Summarize](skill://skill-1)');
  });

  it('removes executable content from pasted command badge HTML', () => {
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');
    const range = document.createRange();
    range.setStart(editor, 0);
    range.collapse(true);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    const maliciousHtml = `
      <span
        data-command-badge="true"
        data-command-id="skill"
        data-command-metadata='{"id":"skill-1"}'
        contenteditable="false"
        class="malicious"
        style="background-image: url(javascript:alert(1))"
        data-untrusted="true"
        onmouseover="alert(1)"
      >
        <span data-command-badge-label="true">/Summarize</span>
        <img src="invalid" onerror="alert(1)">
        <script>alert(1)</script>
        <svg onload="alert(1)"></svg>
        <a href="javascript:alert(1)">link</a>
      </span>
    `;

    fireEvent.paste(editor, {
      clipboardData: {
        getData: (type: string) => (type === 'text/html' ? maliciousHtml : '/Summarize'),
        items: [],
      },
    });

    const pastedBadge = editor.querySelector(`[${COMMAND_BADGE_ATTRIBUTE}]`);
    expect(pastedBadge).not.toBeNull();
    expect(pastedBadge).not.toHaveAttribute('class');
    expect(pastedBadge).not.toHaveAttribute('style');
    expect(pastedBadge).not.toHaveAttribute('data-untrusted');
    expect(pastedBadge).not.toHaveAttribute('onmouseover');
    expect(pastedBadge?.querySelector('img, script, svg, a')).toBeNull();
  });

  it('calls onPasteFile and inserts a placeholder chip when pasting an image', () => {
    const onPasteFile = jest.fn().mockReturnValue('screenshot.png');
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        onPasteFile={onPasteFile}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');
    editor.focus();
    const range = document.createRange();
    range.setStart(editor, 0);
    range.collapse(true);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    const pngFile = new File([new Uint8Array(4)], 'screenshot.png', { type: 'image/png' });
    const dataTransfer = {
      getData: jest.fn().mockReturnValue(''),
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => pngFile }],
    };

    fireEvent.paste(editor, { clipboardData: dataTransfer });

    expect(onPasteFile).toHaveBeenCalledWith(pngFile);
    expect(editor.querySelector('[data-attachment-placeholder]')).not.toBeNull();
  });

  describe('pasting a file', () => {
    const PDF_FILE = new File([new Uint8Array(4)], 'invoice.pdf', { type: 'application/pdf' });

    const pasteFiles = ({
      acceptedFileMimeTypes,
      onPasteFile,
      onUnsupportedFile,
      files,
    }: {
      acceptedFileMimeTypes?: FileMimeType[];
      onPasteFile: jest.Mock;
      onUnsupportedFile?: jest.Mock;
      files: File[];
    }) => {
      const { messageEditor } = createMockMessageEditor();
      render(
        <MessageEditor
          messageEditor={messageEditor}
          onSubmit={mockOnSubmit}
          onPasteFile={onPasteFile}
          onUnsupportedFile={onUnsupportedFile}
          acceptedFileMimeTypes={acceptedFileMimeTypes}
          data-test-subj="messageEditor"
        />
      );
      const editor = screen.getByTestId('messageEditor');
      editor.focus();
      const range = document.createRange();
      range.setStart(editor, 0);
      range.collapse(true);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);

      fireEvent.paste(editor, {
        clipboardData: {
          getData: jest.fn().mockReturnValue(''),
          items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })),
        },
      });
      return { editor };
    };

    const pasteFile = ({
      file = PDF_FILE,
      ...params
    }: {
      acceptedFileMimeTypes?: FileMimeType[];
      onPasteFile: jest.Mock;
      onUnsupportedFile?: jest.Mock;
      file?: File;
    }) => ({ ...pasteFiles({ ...params, files: [file] }), pastedFile: file });

    it('calls onPasteFile and inserts a binary chip when the type is accepted', () => {
      const onPasteFile = jest.fn().mockReturnValue('invoice.pdf');

      const { editor, pastedFile } = pasteFile({
        acceptedFileMimeTypes: ['application/pdf'],
        onPasteFile,
      });

      expect(onPasteFile).toHaveBeenCalledWith(pastedFile);
      const chip = editor.querySelector('[data-attachment-placeholder]');
      expect(chip).not.toBeNull();
      expect(chip?.getAttribute('data-placeholder-kind')).toBe('binary');
    });

    it('inserts a text chip for a Markdown file with an empty type', () => {
      const onPasteFile = jest.fn().mockReturnValue('notes.md');
      const file = new File(['# Notes'], 'notes.md', { type: '' });

      const { editor } = pasteFile({
        acceptedFileMimeTypes: ['text/markdown'],
        onPasteFile,
        file,
      });

      expect(onPasteFile).toHaveBeenCalledWith(file);
      expect(
        editor.querySelector('[data-attachment-placeholder]')?.getAttribute('data-placeholder-kind')
      ).toBe('text');
    });

    it.each([
      ['notes.txt', 'text/plain'],
      ['data.csv', 'text/csv'],
    ] as const)('inserts a text chip for %s', (name, type) => {
      const onPasteFile = jest.fn().mockReturnValue(name);

      const { editor } = pasteFile({
        acceptedFileMimeTypes: [type],
        onPasteFile,
        file: new File(['a,b'], name, { type: '' }),
      });

      expect(
        editor.querySelector('[data-attachment-placeholder]')?.getAttribute('data-placeholder-kind')
      ).toBe('text');
    });

    it('inserts no chip when onPasteFile refuses the file', () => {
      const onPasteFile = jest.fn().mockReturnValue(undefined);

      const { editor } = pasteFile({
        acceptedFileMimeTypes: ['application/pdf'],
        onPasteFile,
      });

      expect(onPasteFile).toHaveBeenCalled();
      expect(editor.querySelector('[data-attachment-placeholder]')).toBeNull();
    });

    it('ignores the file when no file type is accepted', () => {
      const onPasteFile = jest.fn().mockReturnValue('invoice.pdf');

      const { editor } = pasteFile({ onPasteFile });

      expect(onPasteFile).not.toHaveBeenCalled();
      expect(editor.querySelector('[data-attachment-placeholder]')).toBeNull();
    });

    it('ignores a PDF when only Markdown and text are accepted', () => {
      const onPasteFile = jest.fn().mockReturnValue('invoice.pdf');
      const onUnsupportedFile = jest.fn();

      const { editor } = pasteFile({
        acceptedFileMimeTypes: ['text/markdown', 'text/plain'],
        onPasteFile,
        onUnsupportedFile,
      });

      expect(onPasteFile).not.toHaveBeenCalled();
      expect(onUnsupportedFile).toHaveBeenCalledTimes(1);
      expect(editor.querySelector('[data-attachment-placeholder]')).toBeNull();
    });

    it('calls onUnsupportedFile for a file type that is not accepted', () => {
      const onPasteFile = jest.fn();
      const onUnsupportedFile = jest.fn();

      const { editor } = pasteFile({
        acceptedFileMimeTypes: ['text/markdown'],
        onPasteFile,
        onUnsupportedFile,
        file: new File(['x'], 'report.docx', { type: '' }),
      });

      expect(onUnsupportedFile).toHaveBeenCalledTimes(1);
      expect(onUnsupportedFile).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'report.docx' })
      );
      expect(onPasteFile).not.toHaveBeenCalled();
      expect(editor.querySelector('[data-attachment-placeholder]')).toBeNull();
    });

    it('does not call onUnsupportedFile for an accepted file', () => {
      const onUnsupportedFile = jest.fn();

      pasteFile({
        acceptedFileMimeTypes: ['application/pdf'],
        onPasteFile: jest.fn().mockReturnValue('invoice.pdf'),
        onUnsupportedFile,
      });

      expect(onUnsupportedFile).not.toHaveBeenCalled();
    });

    it('inserts a chip for every accepted file in one paste', () => {
      const onPasteFile = jest.fn((file: File) => file.name);

      const { editor } = pasteFiles({
        acceptedFileMimeTypes: ['text/markdown', 'text/plain'],
        onPasteFile,
        files: [
          new File(['a'], 'a.md', { type: '' }),
          new File(['b'], 'b.txt', { type: 'text/plain' }),
        ],
      });

      expect(onPasteFile).toHaveBeenCalledTimes(2);
      expect(editor.querySelectorAll('[data-attachment-placeholder]')).toHaveLength(2);
    });

    it('inserts the accepted files before an unsupported one, then stops and reports it', () => {
      const onPasteFile = jest.fn((file: File) => file.name);
      const onUnsupportedFile = jest.fn();

      const { editor } = pasteFiles({
        acceptedFileMimeTypes: ['text/markdown', 'text/plain'],
        onPasteFile,
        onUnsupportedFile,
        files: [
          new File(['a'], 'a.md', { type: '' }),
          new File(['x'], 'report.docx', { type: '' }),
          new File(['b'], 'b.txt', { type: 'text/plain' }),
        ],
      });

      expect(onPasteFile).toHaveBeenCalledTimes(1);
      expect(onUnsupportedFile).toHaveBeenCalledTimes(1);
      expect(editor.querySelectorAll('[data-attachment-placeholder]')).toHaveLength(1);
    });

    it('stops pasting after onPasteFile refuses a file', () => {
      const onPasteFile = jest.fn().mockReturnValue(undefined);

      pasteFiles({
        acceptedFileMimeTypes: ['text/markdown'],
        onPasteFile,
        files: [new File(['a'], 'a.md', { type: '' }), new File(['b'], 'b.md', { type: '' })],
      });

      expect(onPasteFile).toHaveBeenCalledTimes(1);
    });

    it('still accepts a Markdown file when only Markdown and text are accepted', () => {
      const onPasteFile = jest.fn().mockReturnValue('notes.md');

      pasteFile({
        acceptedFileMimeTypes: ['text/markdown', 'text/plain'],
        onPasteFile,
        file: new File(['# Notes'], 'notes.md', { type: 'text/markdown' }),
      });

      expect(onPasteFile).toHaveBeenCalled();
    });

    it('ignores a file type that is not supported', () => {
      const onPasteFile = jest.fn().mockReturnValue('report.docx');
      const file = new File([new Uint8Array(4)], 'report.docx', {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });

      const { editor } = pasteFile({
        acceptedFileMimeTypes: ['application/pdf', 'text/markdown', 'text/plain'],
        onPasteFile,
        file,
      });

      expect(onPasteFile).not.toHaveBeenCalled();
      expect(editor.querySelector('[data-attachment-placeholder]')).toBeNull();
    });

    it('marks a binary chip as uploading from uploadingNames', () => {
      const { messageEditor } = createMockMessageEditor();
      const { rerender } = render(
        <MessageEditor
          messageEditor={messageEditor}
          onSubmit={mockOnSubmit}
          data-test-subj="messageEditor"
        />
      );
      const editor = screen.getByTestId('messageEditor');
      editor.appendChild(createAttachmentPlaceholderElement('invoice.pdf', 'binary'));

      rerender(
        <MessageEditor
          messageEditor={messageEditor}
          onSubmit={mockOnSubmit}
          uploadingNames={new Set(['invoice.pdf'])}
          data-test-subj="messageEditor"
        />
      );

      expect(editor.querySelector('[data-attachment-placeholder]')).toHaveAttribute(
        'data-uploading',
        'true'
      );
    });
  });

  it('marks a pasted placeholder chip as uploading immediately', () => {
    const onPasteFile = jest.fn().mockReturnValue('screenshot.png');
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        onPasteFile={onPasteFile}
        uploadingNames={new Set(['screenshot.png'])}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');
    editor.focus();
    const range = document.createRange();
    range.setStart(editor, 0);
    range.collapse(true);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    const pngFile = new File([new Uint8Array(4)], 'screenshot.png', { type: 'image/png' });
    fireEvent.paste(editor, {
      clipboardData: {
        getData: jest.fn().mockReturnValue(''),
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pngFile }],
      },
    });

    const chip = editor.querySelector('[data-attachment-placeholder]') as HTMLElement;
    expect(chip).not.toBeNull();
    expect(chip.getAttribute('data-uploading')).toBe('true');
  });

  it('removes data-uploading from a chip when its name leaves uploadingNames', () => {
    const onPasteFile = jest.fn().mockReturnValue('screenshot.png');
    const { messageEditor } = createMockMessageEditor();
    const { rerender } = render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        onPasteFile={onPasteFile}
        uploadingNames={new Set(['screenshot.png'])}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');
    editor.focus();
    const range = document.createRange();
    range.setStart(editor, 0);
    range.collapse(true);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    const pngFile = new File([new Uint8Array(4)], 'screenshot.png', { type: 'image/png' });
    fireEvent.paste(editor, {
      clipboardData: {
        getData: jest.fn().mockReturnValue(''),
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pngFile }],
      },
    });

    // Upload finishes — rerender with empty uploadingNames
    rerender(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        onPasteFile={onPasteFile}
        uploadingNames={new Set()}
        data-test-subj="messageEditor"
      />
    );

    const chip = editor.querySelector('[data-attachment-placeholder]') as HTMLElement;
    expect(chip).not.toBeNull();
    expect(chip.getAttribute('data-uploading')).toBeNull();
  });

  it('pasting an image inserts a trailing non-breaking space and places the caret after it', () => {
    const onPasteFile = jest.fn().mockReturnValue('screenshot.png');
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        onPasteFile={onPasteFile}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');
    editor.focus();
    const range = document.createRange();
    range.setStart(editor, 0);
    range.collapse(true);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    const pngFile = new File([new Uint8Array(4)], 'screenshot.png', { type: 'image/png' });
    fireEvent.paste(editor, {
      clipboardData: {
        getData: jest.fn().mockReturnValue(''),
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pngFile }],
      },
    });

    const chip = editor.querySelector('[data-attachment-placeholder]') as HTMLElement;
    expect(chip).not.toBeNull();

    const spaceNode = chip.nextSibling;
    expect(spaceNode).not.toBeNull();
    expect(spaceNode?.nodeType).toBe(Node.TEXT_NODE);
    expect(spaceNode?.textContent).toBe(NON_BREAKING_SPACE);

    const currentSel = window.getSelection()!;
    expect(currentSel.rangeCount).toBeGreaterThan(0);
    const currentRange = currentSel.getRangeAt(0);
    expect(currentRange.collapsed).toBe(true);
    expect(currentRange.startContainer).toBe(spaceNode);
    expect(currentRange.startOffset).toBe(1);
  });

  it('does not insert a placeholder when onPasteFile returns undefined', () => {
    const onPasteFile = jest.fn().mockReturnValue(undefined);
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        onPasteFile={onPasteFile}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');
    const pngFile = new File([new Uint8Array(4)], 'screenshot.png', { type: 'image/png' });
    const dataTransfer = {
      getData: jest.fn().mockReturnValue(''),
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => pngFile }],
    };

    fireEvent.paste(editor, { clipboardData: dataTransfer });

    expect(editor.querySelector('[data-attachment-placeholder]')).toBeNull();
  });

  it('leaves plain-text paste to the browser when an image paste handler is registered', () => {
    const onPasteFile = jest.fn();
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        onPasteFile={onPasteFile}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');
    editor.focus();
    const range = document.createRange();
    range.setStart(editor, 0);
    range.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);

    const notPrevented = fireEvent.paste(editor, {
      clipboardData: {
        getData: (type: string) => (type === 'text/plain' ? 'hello world' : ''),
        items: [],
      },
    });

    expect(onPasteFile).not.toHaveBeenCalled();
    expect(notPrevented).toBe(true);
  });

  it('clicking the cross icon removes the chip and fires onChange and onAfterInput', () => {
    const onAfterInput = jest.fn();
    const { messageEditor } = createMockMessageEditor();
    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        onAfterInput={onAfterInput}
        data-test-subj="messageEditor"
      />
    );

    const editor = screen.getByTestId('messageEditor');
    const chip = createAttachmentPlaceholderElement('test.png', 'image');
    editor.appendChild(chip);
    expect(editor.querySelector('[data-attachment-placeholder]')).not.toBeNull();

    const crossIcon = chip.querySelector(
      `[${ATTACHMENT_PLACEHOLDER_REMOVE_ATTRIBUTE}]`
    ) as SVGSVGElement;
    expect(crossIcon).not.toBeNull();

    fireEvent.mouseDown(crossIcon);

    expect(editor.querySelector('[data-attachment-placeholder]')).toBeNull();
    expect(messageEditor.onChange).toHaveBeenCalled();
    expect(onAfterInput).toHaveBeenCalled();
  });

  describe('attachment chip tooltip', () => {
    const renderWithChip = (name: string, widths: { scrollWidth: number; clientWidth: number }) => {
      jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(widths.scrollWidth);
      jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(widths.clientWidth);
      const { messageEditor } = createMockMessageEditor();
      render(
        <MessageEditor
          messageEditor={messageEditor}
          onSubmit={mockOnSubmit}
          data-test-subj="messageEditor"
        />
      );
      const chip = createAttachmentPlaceholderElement(name, 'image');
      screen.getByTestId('messageEditor').appendChild(chip);
      return chip;
    };

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('shows the full name when hovering a chip with a truncated label', async () => {
      const chip = renderWithChip('a-very-long-screenshot-name.png', {
        scrollWidth: 200,
        clientWidth: 100,
      });

      fireEvent.mouseOver(chip);

      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        'a-very-long-screenshot-name.png'
      );
    });

    it('hides the tooltip when the mouse leaves the editor', async () => {
      const chip = renderWithChip('a-very-long-screenshot-name.png', {
        scrollWidth: 200,
        clientWidth: 100,
      });
      fireEvent.mouseOver(chip);
      expect(await screen.findByRole('tooltip')).toBeInTheDocument();

      fireEvent.mouseLeave(screen.getByTestId('messageEditor'));

      await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    });

    it('hides the tooltip when the user types', async () => {
      const chip = renderWithChip('a-very-long-screenshot-name.png', {
        scrollWidth: 200,
        clientWidth: 100,
      });
      fireEvent.mouseOver(chip);
      expect(await screen.findByRole('tooltip')).toBeInTheDocument();

      fireEvent.input(screen.getByTestId('messageEditor'));

      await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    });

    it('hides the tooltip when the page scrolls, not only the editor', async () => {
      const chip = renderWithChip('a-very-long-screenshot-name.png', {
        scrollWidth: 200,
        clientWidth: 100,
      });
      fireEvent.mouseOver(chip);
      expect(await screen.findByRole('tooltip')).toBeInTheDocument();

      fireEvent.scroll(document.body);

      await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    });

    it('hides the tooltip when a key is pressed, e.g. Enter to send', async () => {
      const chip = renderWithChip('a-very-long-screenshot-name.png', {
        scrollWidth: 200,
        clientWidth: 100,
      });
      fireEvent.mouseOver(chip);
      expect(await screen.findByRole('tooltip')).toBeInTheDocument();

      fireEvent.keyDown(screen.getByTestId('messageEditor'), { key: 'Enter' });

      await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    });
  });

  it('calls handleCommandSelect when a menu option is clicked', () => {
    const { messageEditor } = createMockMessageEditor();
    messageEditor.commandMatch = {
      isActive: true,
      activeCommand: {
        command: {
          id: CommandId.Skill,
          sequence: '/',
          name: 'Skill',
          scheme: 'skill',
          menuComponent: ClickableMenuComponent,
        },
        commandStartOffset: 0,
        isAtStart: true,
        query: '',
      },
      hasVisibleContent: true,
    };

    render(
      <MessageEditor
        messageEditor={messageEditor}
        onSubmit={mockOnSubmit}
        data-test-subj="messageEditor"
      />
    );

    fireEvent.click(screen.getByTestId('menuOption'));

    expect(messageEditor.handleCommandSelect).toHaveBeenCalledWith(mockBadgeData);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { useKibana } from '../../../../hooks/use_kibana';
import { useConversationContext } from '../../../../context/conversation/conversation_context';
import { UserMessageText } from './user_message_text';

jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: jest.fn(),
}));

jest.mock('../../../../context/conversation/conversation_context', () => ({
  useConversationContext: jest.fn(),
}));

const mockUseKibana = jest.mocked(useKibana);
const mockUseConversationContext = jest.mocked(useConversationContext);

const navigateToUrl = jest.fn();
const reportEvent = jest.fn();
const isInternalUrl = (url: string) =>
  new URL(url, window.location.href).origin === window.location.origin;

const renderWithProvider = (ui: React.ReactElement) => {
  return render(
    <I18nProvider>
      <EuiProvider>{ui}</EuiProvider>
    </I18nProvider>
  );
};

const mockConversationContext = (isEmbeddedContext: boolean) => {
  mockUseConversationContext.mockReturnValue({
    isEmbeddedContext,
  } as ReturnType<typeof useConversationContext>);
};

describe('UserMessageText', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseKibana.mockReturnValue({
      services: {
        http: { externalUrl: { isInternalUrl } },
        application: { navigateToUrl },
        analytics: { reportEvent },
      },
    } as unknown as ReturnType<typeof useKibana>);
    mockConversationContext(false);
  });

  describe('plain text', () => {
    it('renders plain text without badges', () => {
      renderWithProvider(<UserMessageText text="hello world" />);

      expect(screen.getByText('hello world')).toBeInTheDocument();
    });

    it('renders empty text', () => {
      const { container } = renderWithProvider(<UserMessageText text="" />);

      expect(container).toBeInTheDocument();
    });

    it('preserves single newlines (Shift+Enter) as line breaks within one paragraph', () => {
      const { container } = renderWithProvider(
        <UserMessageText text={'First line\nSecond line\nThird line'} />
      );

      // A single paragraph, not three, with <br> elements marking each line break.
      expect(container.querySelectorAll('p')).toHaveLength(1);
      expect(container.querySelectorAll('br')).toHaveLength(2);
      expect(screen.getByText(/First line/)).toBeInTheDocument();
      expect(screen.getByText(/Second line/)).toBeInTheDocument();
      expect(screen.getByText(/Third line/)).toBeInTheDocument();
    });

    it('does not mangle ES|QL-like pasted content (pipes, underscored field names)', () => {
      renderWithProvider(
        <UserMessageText text={'FROM logs-* | WHERE host_name == "server_1" AND bytes > 1000'} />
      );

      expect(
        screen.getByText('FROM logs-* | WHERE host_name == "server_1" AND bytes > 1000')
      ).toBeInTheDocument();
    });

    it('does not turn a pasted JSON blob into a table or emphasis', () => {
      const { container } = renderWithProvider(
        <UserMessageText text={'{"key": "value", "nested_field": 42}'} />
      );

      expect(screen.getByText('{"key": "value", "nested_field": 42}')).toBeInTheDocument();
      expect(container.querySelector('table')).not.toBeInTheDocument();
      expect(container.querySelector('em')).not.toBeInTheDocument();
    });
  });

  describe('markdown formatting', () => {
    it('renders bold, italic and strikethrough', () => {
      const { container } = renderWithProvider(
        <UserMessageText text="This is **bold**, this is _italic_, and this is ~~gone~~." />
      );

      expect(container.querySelector('strong')).toHaveTextContent('bold');
      expect(container.querySelector('em')).toHaveTextContent('italic');
      expect(container.querySelector('del')).toHaveTextContent('gone');
    });

    it('renders headings', () => {
      renderWithProvider(<UserMessageText text={'# Heading 1\n\n## Heading 2'} />);

      expect(screen.getByRole('heading', { level: 1, name: 'Heading 1' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 2, name: 'Heading 2' })).toBeInTheDocument();
    });

    it('renders ordered and unordered lists, including nesting', () => {
      const { container } = renderWithProvider(
        <UserMessageText text={'- item one\n- item two\n  - nested item\n\n1. first\n2. second'} />
      );

      const lists = container.querySelectorAll('ul, ol');
      expect(lists.length).toBeGreaterThanOrEqual(3); // outer ul, nested ul, ol
      expect(screen.getByText('item one')).toBeInTheDocument();
      expect(screen.getByText('nested item')).toBeInTheDocument();
      expect(screen.getByText('first')).toBeInTheDocument();
      expect(screen.getByText('second')).toBeInTheDocument();
    });

    it('renders inline code and fenced code blocks', () => {
      const { container } = renderWithProvider(
        <UserMessageText text={'Use `EuiMarkdownFormat` for this.\n\n```js\nconst x = 1;\n```'} />
      );

      expect(container.querySelector('code')).toHaveTextContent('EuiMarkdownFormat');
      // Prism syntax highlighting splits the code into multiple <span> tokens, so match on the
      // block's overall text content rather than a single text node.
      expect(container.querySelector('pre')).toHaveTextContent('const x = 1;');
    });

    it('renders ES|QL fenced code blocks', () => {
      const { container } = renderWithProvider(
        <UserMessageText text={'```esql\nFROM logs-* | LIMIT 10\n```'} />
      );

      expect(container.querySelector('pre')).toHaveTextContent('FROM logs-* | LIMIT 10');
    });

    it('renders GFM tables', () => {
      renderWithProvider(<UserMessageText text={'| A | B |\n| --- | --- |\n| foo | bar |'} />);

      expect(screen.getByRole('table')).toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: 'A' })).toBeInTheDocument();
      expect(screen.getByRole('cell', { name: 'foo' })).toBeInTheDocument();
    });

    it('renders blockquotes', () => {
      const { container } = renderWithProvider(<UserMessageText text="> quoted line" />);

      expect(container.querySelector('blockquote')).toHaveTextContent('quoted line');
    });
  });

  describe('plain links', () => {
    it('renders a real link that opens in a new tab', () => {
      renderWithProvider(<UserMessageText text="Check out [Elastic](https://www.elastic.co)." />);

      const link = screen.getByRole('link', { name: 'Elastic' });
      expect(link).toHaveAttribute('href', 'https://www.elastic.co');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', expect.stringContaining('noreferrer'));
    });

    it('shows the external link confirmation modal when clicking an external link', () => {
      renderWithProvider(<UserMessageText text="Check out [Elastic](https://www.elastic.co)." />);

      const link = screen.getByRole('link', { name: 'Elastic' });
      const notPrevented = fireEvent.click(link);

      expect(notPrevented).toBe(false);
      const dialog = screen.getByRole('alertdialog');
      expect(within(dialog).getByText('https://www.elastic.co')).toBeInTheDocument();
      expect(navigateToUrl).not.toHaveBeenCalled();
    });

    it('closes the modal without opening the link when cancelled', () => {
      const openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
      renderWithProvider(<UserMessageText text="[Elastic](https://www.elastic.co)" />);

      fireEvent.click(screen.getByRole('link', { name: 'Elastic' }));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(openSpy).not.toHaveBeenCalled();
      openSpy.mockRestore();
    });

    it('opens the link in a new tab when confirmed', () => {
      const openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
      renderWithProvider(<UserMessageText text="[Elastic](https://www.elastic.co)" />);

      fireEvent.click(screen.getByRole('link', { name: 'Elastic' }));
      fireEvent.click(screen.getByRole('button', { name: 'Open in new tab' }));

      expect(openSpy).toHaveBeenCalledWith('https://www.elastic.co', '_blank', 'noreferrer');
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      openSpy.mockRestore();
    });

    it('treats protocol-relative links as external', () => {
      renderWithProvider(<UserMessageText text="[Other host](//example.com/path)" />);

      const notPrevented = fireEvent.click(screen.getByRole('link', { name: 'Other host' }));

      expect(notPrevented).toBe(false);
      expect(
        within(screen.getByRole('alertdialog')).getByText('//example.com/path')
      ).toBeInTheDocument();
    });

    it('lets target="_blank" handle internal links on the full page', () => {
      const href = `${window.location.origin}/app/dashboards`;
      renderWithProvider(<UserMessageText text={`[Dashboards](${href})`} />);

      const notPrevented = fireEvent.click(screen.getByRole('link', { name: 'Dashboards' }));

      expect(notPrevented).toBe(true);
      expect(navigateToUrl).not.toHaveBeenCalled();
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('navigates in the current window for internal links in the sidebar', () => {
      mockConversationContext(true);
      const href = `${window.location.origin}/app/dashboards`;
      renderWithProvider(<UserMessageText text={`[Dashboards](${href})`} />);

      const notPrevented = fireEvent.click(screen.getByRole('link', { name: 'Dashboards' }));

      expect(notPrevented).toBe(false);
      expect(navigateToUrl).toHaveBeenCalledWith(href);
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('falls back to literal text for a disallowed URL scheme', () => {
      renderWithProvider(<UserMessageText text="[/Unknown](unknown://id-1)" />);

      expect(screen.getByText('[/Unknown](unknown://id-1)')).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });
  });

  describe('badges', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('renders a command badge from serialized format', () => {
      renderWithProvider(<UserMessageText text="[/Summarize](skill://skill-1)" />);

      expect(screen.getByText('/Summarize')).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('does not show the external link modal when clicking a badge', () => {
      renderWithProvider(<UserMessageText text="[/Summarize](skill://skill-1)" />);

      fireEvent.click(screen.getByText('/Summarize'));

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('renders mixed text and command badges', () => {
      renderWithProvider(<UserMessageText text="Use [/Summarize](skill://skill-1) to do this" />);

      expect(screen.getByText('/Summarize')).toBeInTheDocument();
      expect(screen.getByText(/Use/)).toBeInTheDocument();
      expect(screen.getByText(/to do this/)).toBeInTheDocument();
    });

    it('renders SML badges with full type/title text', () => {
      renderWithProvider(<UserMessageText text="[@dashboard/A](sml://entry-1)" />);

      expect(screen.getByText('@dashboard/A')).toBeInTheDocument();
    });

    it('renders a mention as a badge with the name saved at send time, without a link', () => {
      renderWithProvider(
        <UserMessageText text="[@Julian Rosado](mention://u_julian_0?kind=user) look at this" />
      );

      expect(screen.getByText('@Julian Rosado')).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      expect(screen.getByText(/look at this/)).toBeInTheDocument();
    });

    it('renders mentions, file names and picture names as hollow badges', () => {
      renderWithProvider(
        <UserMessageText text="[@Julian Rosado](mention://u_julian_0?kind=user) [a.md](text://a.md) [p.png](image://p.png)" />
      );

      ['@Julian Rosado', 'a.md', 'p.png'].forEach((label) => {
        expect(screen.getByText(label).closest('.euiBadge')).toBeInTheDocument();
      });
    });

    it('does not make a mention badge a keyboard stop, as it has nothing to do', () => {
      renderWithProvider(
        <UserMessageText text="[@Julian Rosado](mention://u_julian_0?kind=user) look" />
      );

      expect(screen.getByText('@Julian Rosado').closest('.euiBadge')).not.toHaveAttribute(
        'tabindex'
      );
    });

    it('darkens a mention badge while it is hovered', () => {
      renderWithProvider(
        <UserMessageText text="[@Julian Rosado](mention://u_julian_0?kind=user) look" />
      );

      expect(screen.getByText('@Julian Rosado').closest('.euiBadge')).toHaveStyleRule(
        'background-color',
        expect.any(String),
        { target: ':hover' }
      );
    });

    it.each(['@dashboard/logs-*,metrics-*', '@dashboard/a `code` b', '@dashboard/~~old~~ sales'])(
      'renders markdown characters in a command badge label literally: %s',
      (label) => {
        const { container } = renderWithProvider(
          <UserMessageText text={`[${label}](sml://entry-1)`} />
        );

        expect(screen.getByText(label)).toBeInTheDocument();
        expect(container.querySelector('em, code, del')).not.toBeInTheDocument();
      }
    );

    it('renders a badge whose label contains escaped brackets', () => {
      renderWithProvider(
        <UserMessageText text="[#dashboard/\[Elastic Security\] Rules](sml://dashboard%3Asec-dash)" />
      );

      expect(screen.getByText('#dashboard/[Elastic Security] Rules')).toBeInTheDocument();
    });

    it('renders an image badge for image scheme links', () => {
      renderWithProvider(<UserMessageText text="[photo.png](image://photo.png)" />);

      expect(screen.getByText('photo.png')).toBeInTheDocument();
    });

    it('renders a file badge for text scheme links, with the name decoded', () => {
      renderWithProvider(<UserMessageText text="Read [my notes.md](text://my%20notes.md)" />);

      expect(screen.getByText('my notes.md')).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('renders a file badge for binary scheme links, with the name decoded', () => {
      renderWithProvider(
        <UserMessageText text="Read [My invoice.pdf](binary://My%20invoice.pdf)" />
      );

      expect(screen.getByText('My invoice.pdf')).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it.each([
      ['an image', '[photo.png](image://photo.png)', 'photo.png'],
      ['a text file', '[notes.md](text://notes.md)', 'notes.md'],
    ])('shows no tooltip when the name of %s fits', async (_label, text, name) => {
      jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(100);
      jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100);
      renderWithProvider(<UserMessageText text={text} />);

      await userEvent.hover(screen.getByText(name));

      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    it.each([
      ['an image', 'image', 'a-very-long-screenshot-name.png'],
      ['a text file', 'text', 'a-very-long-meeting-notes-file.md'],
      ['a PDF', 'binary', 'a-very-long-invoice-file-name.pdf'],
    ])(
      'shows the full name in a tooltip when the name of %s is cut',
      async (_label, scheme, name) => {
        jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(200);
        jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100);
        renderWithProvider(<UserMessageText text={`[${name}](${scheme}://${name})`} />);

        await userEvent.hover(screen.getByText(name));

        expect(await screen.findByRole('tooltip')).toHaveTextContent(name);
      }
    );

    it('renders image badge alongside plain text', () => {
      renderWithProvider(
        <UserMessageText text="See [screenshot.png](image://screenshot.png) for details" />
      );

      expect(screen.getByText('screenshot.png')).toBeInTheDocument();
      expect(screen.getByText(/See/)).toBeInTheDocument();
      expect(screen.getByText(/for details/)).toBeInTheDocument();
    });

    it('decodes percent-encoded image names', () => {
      renderWithProvider(
        <UserMessageText text="[Screenshot (1).png](image://Screenshot%20%281%29.png)" />
      );

      expect(screen.getByText('Screenshot (1).png')).toBeInTheDocument();
    });

    it('renders a badge nested inside a list item', () => {
      renderWithProvider(<UserMessageText text="- Use [/Summarize](skill://skill-1) first" />);

      expect(screen.getByRole('listitem')).toHaveTextContent('Use /Summarize first');
      expect(screen.getByText('/Summarize')).toBeInTheDocument();
    });

    it('renders a badge nested inside bold text', () => {
      const { container } = renderWithProvider(
        <UserMessageText text="Also **bold with [/Summarize](skill://skill-1) inside**." />
      );

      const strong = container.querySelector('strong');
      expect(strong).toHaveTextContent('bold with /Summarize inside');
      expect(screen.getByText('/Summarize')).toBeInTheDocument();
    });

    describe('onHoverAttachment', () => {
      it('calls onHoverAttachment with the image name on mouse enter', () => {
        const onHoverAttachment = jest.fn();
        renderWithProvider(
          <UserMessageText
            text="[photo.png](image://photo.png)"
            onHoverAttachment={onHoverAttachment}
          />
        );

        const badge = screen.getByText('photo.png').closest('span')!;
        fireEvent.mouseEnter(badge);
        expect(onHoverAttachment).toHaveBeenCalledWith('photo.png');
      });

      it('calls onHoverAttachment with null on mouse leave', () => {
        const onHoverAttachment = jest.fn();
        renderWithProvider(
          <UserMessageText
            text="[photo.png](image://photo.png)"
            onHoverAttachment={onHoverAttachment}
          />
        );

        const badge = screen.getByText('photo.png').closest('span')!;
        fireEvent.mouseLeave(badge);
        expect(onHoverAttachment).toHaveBeenCalledWith(null);
      });

      it.each([
        ['mouse enter', 'mouseEnter', 'invoice.pdf'],
        ['mouse leave', 'mouseLeave', null],
      ] as const)(
        'calls onHoverAttachment for a document badge on %s',
        (_label, event, expected) => {
          const onHoverAttachment = jest.fn();
          renderWithProvider(
            <UserMessageText
              text="[invoice.pdf](binary://invoice.pdf)"
              onHoverAttachment={onHoverAttachment}
            />
          );

          fireEvent[event](screen.getByText('invoice.pdf').closest('span')!);

          expect(onHoverAttachment).toHaveBeenCalledWith(expected);
        }
      );

      it('does not crash when onHoverAttachment is not provided', () => {
        renderWithProvider(<UserMessageText text="[photo.png](image://photo.png)" />);
        const badge = screen.getByText('photo.png').closest('span')!;
        expect(() => {
          fireEvent.mouseEnter(badge);
          fireEvent.mouseLeave(badge);
        }).not.toThrow();
      });
    });
  });
});

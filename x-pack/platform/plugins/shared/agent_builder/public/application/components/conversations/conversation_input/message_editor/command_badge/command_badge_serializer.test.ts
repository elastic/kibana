/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { deserializeInputSegments } from './command_badge_serializer';
import { serializeEditorContent, encodeAttachmentName } from '../serialize';
import { createCommandBadgeElement } from './create_badge_element';
import { createAttachmentPlaceholderElement } from '../attachment_placeholder';
import { CommandId } from '../command_menu/types';

describe('serializeEditorContent', () => {
  it('serializes plain text', () => {
    const div = document.createElement('div');
    div.appendChild(document.createTextNode('hello world'));

    expect(serializeEditorContent(div)).toBe('hello world');
  });

  it('serializes a badge element', () => {
    const div = document.createElement('div');
    const badge = createCommandBadgeElement({
      commandId: CommandId.Skill,
      label: 'Summarize',
      id: 'skill-1',
      metadata: {},
    });
    div.appendChild(badge);

    expect(serializeEditorContent(div)).toBe('[/Summarize](skill://skill-1)');
  });

  it('serializes mixed text and badges', () => {
    const div = document.createElement('div');
    div.appendChild(document.createTextNode('Use '));
    div.appendChild(
      createCommandBadgeElement({
        commandId: CommandId.Skill,
        label: 'Summarize',
        id: 'skill-1',
        metadata: {},
      })
    );
    div.appendChild(document.createTextNode(' to do this'));

    expect(serializeEditorContent(div)).toBe('Use [/Summarize](skill://skill-1) to do this');
  });

  it('serializes multiple badges', () => {
    const div = document.createElement('div');
    div.appendChild(
      createCommandBadgeElement({
        commandId: CommandId.Skill,
        label: 'Summarize',
        id: 'skill-1',
        metadata: {},
      })
    );
    div.appendChild(document.createTextNode(' and '));
    div.appendChild(
      createCommandBadgeElement({
        commandId: CommandId.Skill,
        label: 'Translate',
        id: 'skill-2',
        metadata: {},
      })
    );

    expect(serializeEditorContent(div)).toBe(
      '[/Summarize](skill://skill-1) and [/Translate](skill://skill-2)'
    );
  });

  it('serializes badge with additional metadata as query params', () => {
    const div = document.createElement('div');
    div.appendChild(
      createCommandBadgeElement({
        commandId: CommandId.Skill,
        label: 'Test',
        id: 'skill-1',
        metadata: { type: 'security' },
      })
    );

    expect(serializeEditorContent(div)).toBe('[/Test](skill://skill-1?type=security)');
  });

  it('preserves line breaks from <br> elements', () => {
    const div = document.createElement('div');
    div.appendChild(document.createTextNode('Hi can you tell'));
    div.appendChild(document.createElement('br'));
    div.appendChild(document.createTextNode('me the'));
    div.appendChild(document.createElement('br'));
    div.appendChild(document.createTextNode('wheather ?'));

    expect(serializeEditorContent(div)).toBe('Hi can you tell\nme the\nwheather ?');
  });

  it('skips the trailing <br> the browser adds to keep the last line visible', () => {
    const div = document.createElement('div');
    div.appendChild(document.createTextNode('line1\nline2\n'));
    div.appendChild(document.createElement('br'));

    expect(serializeEditorContent(div)).toBe('line1\nline2\n');
  });

  it('skips a trailing <br> followed by an empty text node', () => {
    const div = document.createElement('div');
    div.appendChild(document.createTextNode('ALL'));
    div.appendChild(document.createElement('br'));
    div.appendChild(document.createTextNode(''));

    expect(serializeEditorContent(div)).toBe('ALL');
  });

  it('preserves line breaks adjacent to badges', () => {
    const div = document.createElement('div');
    div.appendChild(document.createTextNode('Use '));
    div.appendChild(
      createCommandBadgeElement({
        commandId: CommandId.Skill,
        label: 'Summarize',
        id: 'skill-1',
        metadata: {},
      })
    );
    div.appendChild(document.createElement('br'));
    div.appendChild(document.createTextNode('on this'));

    expect(serializeEditorContent(div)).toBe('Use [/Summarize](skill://skill-1)\non this');
  });

  it('serializes an SML badge element', () => {
    const div = document.createElement('div');
    const badge = createCommandBadgeElement({
      commandId: CommandId.Sml,
      label: 'visualization/Pacific Sales',
      id: 'entry-1',
      metadata: {},
    });
    div.appendChild(badge);

    expect(serializeEditorContent(div)).toBe('[#visualization/Pacific Sales](sml://entry-1)');
  });

  it('serializes a mention badge with its kind', () => {
    const div = document.createElement('div');
    div.appendChild(
      createCommandBadgeElement({
        commandId: CommandId.Mention,
        label: 'Julian Rosado',
        id: 'u_julian_0',
        metadata: { kind: 'user' },
      })
    );

    expect(serializeEditorContent(div)).toBe('[@Julian Rosado](mention://u_julian_0?kind=user)');
  });

  it('serializes an image placeholder element', () => {
    const div = document.createElement('div');
    div.appendChild(createAttachmentPlaceholderElement('photo.png', 'image'));

    expect(serializeEditorContent(div)).toBe('[photo.png](image://photo.png)');
  });

  it('serializes an image placeholder with special characters in name', () => {
    const div = document.createElement('div');
    div.appendChild(createAttachmentPlaceholderElement('Screenshot (1).png', 'image'));

    expect(serializeEditorContent(div)).toBe(
      '[Screenshot (1).png](image://Screenshot%20%281%29.png)'
    );
  });

  it('serializes a text file placeholder element with the text scheme', () => {
    const div = document.createElement('div');
    div.appendChild(createAttachmentPlaceholderElement('my notes (1).md', 'text'));

    expect(serializeEditorContent(div)).toBe('[my notes (1).md](text://my%20notes%20%281%29.md)');
  });

  it('serializes a binary placeholder element with the binary scheme', () => {
    const div = document.createElement('div');
    div.appendChild(createAttachmentPlaceholderElement('My invoice (1).pdf', 'binary'));

    expect(serializeEditorContent(div)).toBe(
      '[My invoice (1).pdf](binary://My%20invoice%20%281%29.pdf)'
    );
  });

  it('adds the attachment id of a binary placeholder as a query', () => {
    const div = document.createElement('div');
    div.appendChild(createAttachmentPlaceholderElement('invoice.pdf', 'binary', 'att 1'));

    expect(serializeEditorContent(div)).toBe('[invoice.pdf](binary://invoice.pdf?id=att%201)');
  });

  it('strips brackets from image display name', () => {
    const div = document.createElement('div');
    div.appendChild(createAttachmentPlaceholderElement('file[1].png', 'image'));

    expect(serializeEditorContent(div)).toBe('[file1.png](image://file%5B1%5D.png)');
  });
});

describe('encodeAttachmentName', () => {
  it('encodes spaces', () => {
    expect(encodeAttachmentName('my file.png')).toBe('my%20file.png');
  });

  it('encodes parentheses', () => {
    expect(encodeAttachmentName('Screenshot (1).png')).toBe('Screenshot%20%281%29.png');
  });

  it('leaves normal filenames unchanged', () => {
    expect(encodeAttachmentName('photo.png')).toBe('photo.png');
  });
});

describe('deserializeInputSegments', () => {
  it('returns plain text as a single text segment', () => {
    const segments = deserializeInputSegments('hello world');

    expect(segments).toEqual([{ type: 'text', value: 'hello world' }]);
  });

  it('parses a badge', () => {
    const segments = deserializeInputSegments('[/Summarize](skill://skill-1)');

    expect(segments).toEqual([
      {
        type: 'badge',
        data: {
          commandId: CommandId.Skill,
          label: 'Summarize',
          id: 'skill-1',
          metadata: {},
        },
      },
    ]);
  });

  it('parses mixed text and badges', () => {
    const segments = deserializeInputSegments('Use [/Summarize](skill://skill-1) to do this');

    expect(segments).toEqual([
      { type: 'text', value: 'Use ' },
      {
        type: 'badge',
        data: {
          commandId: CommandId.Skill,
          label: 'Summarize',
          id: 'skill-1',
          metadata: {},
        },
      },
      { type: 'text', value: ' to do this' },
    ]);
  });

  it('returns empty array for empty string', () => {
    expect(deserializeInputSegments('')).toEqual([]);
  });

  it('preserves unknown schemes as text', () => {
    const segments = deserializeInputSegments('[/Unknown](unknown://id-1)');

    expect(segments).toEqual([{ type: 'text', value: '[/Unknown](unknown://id-1)' }]);
  });

  it('parses badge with query params as metadata', () => {
    const segments = deserializeInputSegments(
      '[/Dashboard](skill://dash-1?type=security&view=grid)'
    );

    expect(segments).toEqual([
      {
        type: 'badge',
        data: {
          commandId: CommandId.Skill,
          label: 'Dashboard',
          id: 'dash-1',
          metadata: { type: 'security', view: 'grid' },
        },
      },
    ]);
  });

  it('handles id containing slash characters', () => {
    const segments = deserializeInputSegments('[/My Skill](skill://folder/skill-1)');

    expect(segments).toEqual([
      {
        type: 'badge',
        data: {
          commandId: CommandId.Skill,
          label: 'My Skill',
          id: 'folder/skill-1',
          metadata: {},
        },
      },
    ]);
  });

  it('parses an SML badge', () => {
    const segments = deserializeInputSegments('[#visualization/Pacific Sales](sml://entry-1)');

    expect(segments).toEqual([
      {
        type: 'badge',
        data: {
          commandId: CommandId.Sml,
          label: 'visualization/Pacific Sales',
          id: 'entry-1',
          metadata: {},
        },
      },
    ]);
  });

  it('drops the previous trigger from the label of a badge serialized with it', () => {
    const segments = deserializeInputSegments('[@visualization/Pacific Sales](sml://entry-1)');

    expect(segments).toEqual([
      {
        type: 'badge',
        data: {
          commandId: CommandId.Sml,
          label: 'visualization/Pacific Sales',
          id: 'entry-1',
          metadata: {},
        },
      },
    ]);
  });

  it('parses a mention badge with its kind', () => {
    const segments = deserializeInputSegments('[@Elastic AI Agent](mention://my-agent?kind=agent)');

    expect(segments).toEqual([
      {
        type: 'badge',
        data: {
          commandId: CommandId.Mention,
          label: 'Elastic AI Agent',
          id: 'my-agent',
          metadata: { kind: 'agent' },
        },
      },
    ]);
  });

  it('parses an image segment', () => {
    const segments = deserializeInputSegments('[photo.png](image://photo.png)');

    expect(segments).toEqual([{ type: 'attachment', kind: 'image', name: 'photo.png' }]);
  });

  it('parses a text file segment', () => {
    const segments = deserializeInputSegments('[my notes.md](text://my%20notes.md)');

    expect(segments).toEqual([{ type: 'attachment', kind: 'text', name: 'my notes.md' }]);
  });

  it('parses the attachment id of a text file segment', () => {
    const segments = deserializeInputSegments('[notes.md](text://notes.md?id=att-1)');

    expect(segments).toEqual([
      { type: 'attachment', kind: 'text', name: 'notes.md', attachmentId: 'att-1' },
    ]);
  });

  it('preserves a text file link with malformed percent-encoding as text', () => {
    const segments = deserializeInputSegments('[x](text://bad%.md)');

    expect(segments).toEqual([{ type: 'text', value: '[x](text://bad%.md)' }]);
  });

  it('parses a binary segment', () => {
    const segments = deserializeInputSegments('[My invoice.pdf](binary://My%20invoice.pdf)');

    expect(segments).toEqual([{ type: 'attachment', kind: 'binary', name: 'My invoice.pdf' }]);
  });

  it('parses the attachment id of a binary segment', () => {
    const segments = deserializeInputSegments('[invoice.pdf](binary://invoice.pdf?id=att%201)');

    expect(segments).toEqual([
      { type: 'attachment', kind: 'binary', name: 'invoice.pdf', attachmentId: 'att 1' },
    ]);
  });

  it('preserves a binary link with malformed percent-encoding as text', () => {
    const segments = deserializeInputSegments('[x](binary://bad%.pdf)');

    expect(segments).toEqual([{ type: 'text', value: '[x](binary://bad%.pdf)' }]);
  });

  it('decodes percent-encoded image names', () => {
    const segments = deserializeInputSegments(
      '[Screenshot (1).png](image://Screenshot%20%281%29.png)'
    );

    expect(segments).toEqual([{ type: 'attachment', kind: 'image', name: 'Screenshot (1).png' }]);
  });

  it('preserves an image link with malformed percent-encoding as text', () => {
    const segments = deserializeInputSegments('[x](image://bad%.png)');

    expect(segments).toEqual([{ type: 'text', value: '[x](image://bad%.png)' }]);
  });

  it('parses image segment mixed with text', () => {
    const segments = deserializeInputSegments('See [photo.png](image://photo.png) here');

    expect(segments).toEqual([
      { type: 'text', value: 'See ' },
      { type: 'attachment', kind: 'image', name: 'photo.png' },
      { type: 'text', value: ' here' },
    ]);
  });
});

describe('round-trip serialization', () => {
  it('serialize → deserialize → serialize produces same output', () => {
    const original = 'Use [/Summarize](skill://skill-1) to do this';
    const segments = deserializeInputSegments(original);

    // Rebuild DOM from segments
    const div = document.createElement('div');
    for (const segment of segments) {
      if (segment.type === 'text') {
        div.appendChild(document.createTextNode(segment.value));
      } else if (segment.type === 'badge') {
        div.appendChild(createCommandBadgeElement(segment.data));
      }
    }

    expect(serializeEditorContent(div)).toBe(original);
  });

  it('round-trips badge with additional metadata', () => {
    const original = '[/Test](skill://skill-1?type=security)';
    const segments = deserializeInputSegments(original);

    const div = document.createElement('div');
    for (const segment of segments) {
      if (segment.type === 'text') {
        div.appendChild(document.createTextNode(segment.value));
      } else if (segment.type === 'badge') {
        div.appendChild(createCommandBadgeElement(segment.data));
      }
    }

    expect(serializeEditorContent(div)).toBe(original);
  });

  it('round-trips a mention badge', () => {
    const original = 'Hi [@Julian Rosado](mention://u_julian_0?kind=user), look';
    const segments = deserializeInputSegments(original);

    const div = document.createElement('div');
    for (const segment of segments) {
      if (segment.type === 'text') {
        div.appendChild(document.createTextNode(segment.value));
      } else if (segment.type === 'badge') {
        div.appendChild(createCommandBadgeElement(segment.data));
      }
    }

    expect(serializeEditorContent(div)).toBe(original);
  });

  it('round-trips SML badge', () => {
    const original = 'Ref [#visualization/Pacific Sales](sml://entry-1) here';
    const segments = deserializeInputSegments(original);

    const div = document.createElement('div');
    for (const segment of segments) {
      if (segment.type === 'text') {
        div.appendChild(document.createTextNode(segment.value));
      } else if (segment.type === 'badge') {
        div.appendChild(createCommandBadgeElement(segment.data));
      }
    }

    expect(serializeEditorContent(div)).toBe(original);
  });
});

describe('badges with special characters', () => {
  it('round-trips a label with brackets and an id with a colon, parenthesis and question mark', () => {
    const data = {
      commandId: CommandId.Sml,
      label: 'dashboard/[Elastic Security] Rules \\ v2',
      id: 'dashboard:a b)c?d',
      metadata: {},
    };
    const div = document.createElement('div');
    div.appendChild(createCommandBadgeElement(data));

    const serialized = serializeEditorContent(div);

    expect(serialized).toBe(
      '[#dashboard/\\[Elastic Security\\] Rules \\\\ v2](sml://dashboard%3Aa%20b%29c%3Fd)'
    );
    expect(deserializeInputSegments(serialized)).toEqual([{ type: 'badge', data }]);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  setPlaceholderAttachmentIdByName,
  createAttachmentPlaceholderElement,
  getTruncatedPlaceholderTarget,
  isElementAttachmentPlaceholder,
  getPlaceholderNamesFromElement,
  removePlaceholderByName,
  ATTACHMENT_PLACEHOLDER_ATTRIBUTE,
  ATTACHMENT_PLACEHOLDER_ICON_ATTRIBUTE,
  ATTACHMENT_PLACEHOLDER_REMOVE_ATTRIBUTE,
  PLACEHOLDER_KIND_ATTRIBUTE,
  getPlaceholderKind,
  isPlaceholderKind,
  syncChipsUploadingState,
} from './attachment_placeholder';

describe('createAttachmentPlaceholderElement', () => {
  it('creates a span with contenteditable=false and the correct attributes', () => {
    const el = createAttachmentPlaceholderElement('photo.png', 'image');
    expect(el.tagName.toLowerCase()).toBe('span');
    expect(el.contentEditable).toBe('false');
    expect(el.getAttribute(ATTACHMENT_PLACEHOLDER_ATTRIBUTE)).toBe('true');
    expect(el.getAttribute('aria-label')).toBe('photo.png');
    expect(el.title).toBe('');
    expect(el.dataset.placeholderName).toBe('photo.png');
  });

  it('renders the filename as visible text and includes both icons', () => {
    const el = createAttachmentPlaceholderElement('shot.jpeg', 'image');
    expect(el.dataset.placeholderName).toBe('shot.jpeg');
    expect(el.textContent).toContain('shot.jpeg');
    const svgs = el.querySelectorAll('svg');
    expect(svgs.length).toBe(2);
  });

  it('marks the image icon with ATTACHMENT_PLACEHOLDER_ICON_ATTRIBUTE', () => {
    const el = createAttachmentPlaceholderElement('a.png', 'image');
    const iconSvg = el.querySelector(`[${ATTACHMENT_PLACEHOLDER_ICON_ATTRIBUTE}]`);
    expect(iconSvg).not.toBeNull();
  });

  it('marks the cross icon with ATTACHMENT_PLACEHOLDER_REMOVE_ATTRIBUTE', () => {
    const el = createAttachmentPlaceholderElement('a.png', 'image');
    const removeSvg = el.querySelector(`[${ATTACHMENT_PLACEHOLDER_REMOVE_ATTRIBUTE}]`);
    expect(removeSvg).not.toBeNull();
  });

  it('renders image icon first, cross icon second', () => {
    const el = createAttachmentPlaceholderElement('a.png', 'image');
    const svgs = el.querySelectorAll('svg');
    expect(svgs[0].hasAttribute(ATTACHMENT_PLACEHOLDER_ICON_ATTRIBUTE)).toBe(true);
    expect(svgs[1].hasAttribute(ATTACHMENT_PLACEHOLDER_REMOVE_ATTRIBUTE)).toBe(true);
  });

  it('uses correct sizes for each icon', () => {
    const el = createAttachmentPlaceholderElement('a.png', 'image');
    const svgs = el.querySelectorAll('svg');
    svgs.forEach((svg) => {
      expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
    });
    expect(svgs[0].getAttribute('width')).toBe('12');
    expect(svgs[0].getAttribute('height')).toBe('12');
    expect(svgs[1].getAttribute('width')).toBe('12');
    expect(svgs[1].getAttribute('height')).toBe('12');
  });
});

describe('isElementAttachmentPlaceholder', () => {
  it('returns true for a placeholder element', () => {
    expect(
      isElementAttachmentPlaceholder(createAttachmentPlaceholderElement('x.png', 'image'))
    ).toBe(true);
  });

  it('returns false for a regular span', () => {
    const span = document.createElement('span');
    expect(isElementAttachmentPlaceholder(span)).toBe(false);
  });
});

describe('getPlaceholderNamesFromElement', () => {
  it('returns an empty array when no placeholders exist', () => {
    const container = document.createElement('div');
    container.textContent = 'hello';
    expect(getPlaceholderNamesFromElement(container, 'image')).toEqual([]);
  });

  it('returns names of all placeholders in document order', () => {
    const container = document.createElement('div');
    container.appendChild(createAttachmentPlaceholderElement('a.png', 'image'));
    container.appendChild(document.createTextNode(' '));
    container.appendChild(createAttachmentPlaceholderElement('b.png', 'image'));
    expect(getPlaceholderNamesFromElement(container, 'image')).toEqual(['a.png', 'b.png']);
  });
});

describe('removePlaceholderByName', () => {
  it('removes the span matching the given name', () => {
    const container = document.createElement('div');
    container.appendChild(createAttachmentPlaceholderElement('a.png', 'image'));
    container.appendChild(createAttachmentPlaceholderElement('b.png', 'image'));
    removePlaceholderByName(container, 'a.png', 'image');
    expect(getPlaceholderNamesFromElement(container, 'image')).toEqual(['b.png']);
  });

  it('does nothing when the name does not match', () => {
    const container = document.createElement('div');
    container.appendChild(createAttachmentPlaceholderElement('a.png', 'image'));
    removePlaceholderByName(container, 'c.png', 'image');
    expect(getPlaceholderNamesFromElement(container, 'image')).toEqual(['a.png']);
  });

  it('only removes the first match when duplicates exist', () => {
    const container = document.createElement('div');
    container.appendChild(createAttachmentPlaceholderElement('dup.png', 'image'));
    container.appendChild(createAttachmentPlaceholderElement('dup.png', 'image'));
    removePlaceholderByName(container, 'dup.png', 'image');
    expect(getPlaceholderNamesFromElement(container, 'image')).toHaveLength(1);
  });
});

describe('setPlaceholderAttachmentIdByName', () => {
  it('stores the id on the chip with the given name and kind', () => {
    const container = document.createElement('div');
    container.appendChild(createAttachmentPlaceholderElement('a.pdf', 'text'));
    container.appendChild(createAttachmentPlaceholderElement('a.pdf', 'binary'));

    setPlaceholderAttachmentIdByName(container, 'a.pdf', 'binary', 'att-1');

    const [textChip, binaryChip] = Array.from(container.children) as HTMLElement[];
    expect(binaryChip.dataset.attachmentId).toBe('att-1');
    expect(textChip.dataset.attachmentId).toBeUndefined();
  });

  it('does nothing when no chip has the name', () => {
    const container = document.createElement('div');
    container.appendChild(createAttachmentPlaceholderElement('a.pdf', 'binary'));

    setPlaceholderAttachmentIdByName(container, 'b.pdf', 'binary', 'att-1');

    expect((container.firstChild as HTMLElement).dataset.attachmentId).toBeUndefined();
  });
});

describe('binary and text file placeholders', () => {
  it('marks the chip with its kind', () => {
    expect(
      createAttachmentPlaceholderElement('a.png', 'image').getAttribute(PLACEHOLDER_KIND_ATTRIBUTE)
    ).toBe('image');
    expect(
      createAttachmentPlaceholderElement('a.pdf', 'binary').getAttribute(PLACEHOLDER_KIND_ATTRIBUTE)
    ).toBe('binary');
  });

  it('reads the text kind back', () => {
    const chip = createAttachmentPlaceholderElement('a.md', 'text');

    expect(chip.getAttribute(PLACEHOLDER_KIND_ATTRIBUTE)).toBe('text');
    expect(getPlaceholderKind(chip)).toBe('text');
  });

  it('reads the kind back, and no kind from a chip without the attribute', () => {
    expect(getPlaceholderKind(createAttachmentPlaceholderElement('a.pdf', 'binary'))).toBe(
      'binary'
    );
    const noKind = createAttachmentPlaceholderElement('a.png', 'image');
    noKind.removeAttribute(PLACEHOLDER_KIND_ATTRIBUTE);
    expect(getPlaceholderKind(noKind)).toBeUndefined();
  });

  it('draws the document icon instead of the image icon', () => {
    const image = createAttachmentPlaceholderElement('a.png', 'image');
    const pdf = createAttachmentPlaceholderElement('a.pdf', 'binary');
    const imagePath = image.querySelector(`[${ATTACHMENT_PLACEHOLDER_ICON_ATTRIBUTE}] path`);
    const documentPath = pdf.querySelector(`[${ATTACHMENT_PLACEHOLDER_ICON_ATTRIBUTE}] path`);
    expect(documentPath?.getAttribute('d')).not.toBe(imagePath?.getAttribute('d'));
    expect(pdf.querySelectorAll('svg')).toHaveLength(2);
  });

  describe('name helpers filter by kind', () => {
    const setup = () => {
      const container = document.createElement('div');
      container.appendChild(createAttachmentPlaceholderElement('same.name', 'image'));
      container.appendChild(createAttachmentPlaceholderElement('same.name', 'binary'));
      container.appendChild(createAttachmentPlaceholderElement('only.pdf', 'binary'));
      return container;
    };

    it('lists the names of one kind', () => {
      const container = setup();
      expect(getPlaceholderNamesFromElement(container, 'image')).toEqual(['same.name']);
      expect(getPlaceholderNamesFromElement(container, 'binary')).toEqual([
        'same.name',
        'only.pdf',
      ]);
    });

    it('removes a chip of one kind only', () => {
      const container = setup();
      removePlaceholderByName(container, 'same.name', 'binary');
      expect(getPlaceholderNamesFromElement(container, 'image')).toEqual(['same.name']);
      expect(getPlaceholderNamesFromElement(container, 'binary')).toEqual(['only.pdf']);
    });

    it('syncs the uploading state of chips of every kind by name', () => {
      const container = setup();
      syncChipsUploadingState(container, new Set(['only.pdf']));
      const [image, pdf, otherBinary] = Array.from(container.children);
      expect(image.hasAttribute('data-uploading')).toBe(false);
      expect(pdf.hasAttribute('data-uploading')).toBe(false);
      expect(otherBinary.getAttribute('data-uploading')).toBe('true');
    });
  });
});

describe('isPlaceholderKind', () => {
  it.each(['image', 'binary', 'text'])('accepts %s', (kind) => {
    expect(isPlaceholderKind(kind)).toBe(true);
  });

  it.each(['skill', 'text_file', '', null, undefined])('rejects %p', (value) => {
    expect(isPlaceholderKind(value)).toBe(false);
  });
});

describe('getTruncatedPlaceholderTarget', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns the name and position of a chip whose label is truncated', () => {
    jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(200);
    jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100);
    const chip = createAttachmentPlaceholderElement('a-very-long-quarterly-report.pdf', 'binary');
    jest
      .spyOn(chip, 'getBoundingClientRect')
      .mockReturnValue({ left: 10, top: 20, width: 100, height: 20 } as DOMRect);

    expect(getTruncatedPlaceholderTarget(chip)).toEqual({
      name: 'a-very-long-quarterly-report.pdf',
      rect: { left: 10, top: 20, width: 100, height: 20 },
    });
  });

  it('returns null when the label fits', () => {
    jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(100);
    jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100);
    const chip = createAttachmentPlaceholderElement('photo.png', 'image');

    expect(getTruncatedPlaceholderTarget(chip)).toBeNull();
  });
});

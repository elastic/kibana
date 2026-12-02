/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  clickEvent,
  element,
  fullSnapshotEvent,
  metaEvent,
  mutationEvent,
  T0,
  textNode,
  toReplayEvent,
} from '../../test_helpers/replay_events';
import { createEventUrlNeutralizer } from './neutralize_event_urls';

// Built from parts so the repository's no-script-url lint rule does not flag the test data.
const JAVASCRIPT_VOID = `${'javascript'}:void(0)`;
// rrweb's own attribute name does not match the repository's naming convention for literal keys.
const RR_DATA_URL = 'rr_dataURL';
const RR_SCROLL_TOP = 'rr_scrollTop';
const EVIL = 'https://evil.example/p.gif?x=1';
const ALLOWED = 'https://cdn.shop.example/logo.png';

const neutralizer = () =>
  createEventUrlNeutralizer({ allowedOrigins: ['https://cdn.shop.example'] });
const serialize = (value: unknown): string => JSON.stringify(value);

const snapshotWith = (...bodyChildren: unknown[]) =>
  fullSnapshotEvent(T0, [
    element(2, 'html', {}, [element(3, 'head'), element(4, 'body', {}, bodyChildren)]),
  ]);

describe('createEventUrlNeutralizer', () => {
  describe('snapshot attributes', () => {
    it.each([
      ['img src', element(10, 'img', { src: EVIL })],
      ['img srcset', element(10, 'img', { srcset: `${EVIL} 2x` })],
      ['img with a relative src', element(10, 'img', { src: '/relative.png' })],
      ['img with a protocol-relative src', element(10, 'img', { src: '//evil.example/p.gif' })],
      ['video poster', element(10, 'video', { poster: EVIL })],
      ['source srcset', element(10, 'source', { srcset: `${EVIL} 1x, ${EVIL} 2x` })],
      ['legacy body background', element(10, 'body', { background: EVIL })],
      ['svg image href', element(10, 'image', { href: EVIL })],
      ['svg use xlink:href', element(10, 'use', { 'xlink:href': EVIL })],
      ['link href', element(10, 'link', { rel: 'stylesheet', href: EVIL })],
      ['base href', element(10, 'base', { href: EVIL })],
      ['iframe src', element(10, 'iframe', { src: EVIL })],
      ['iframe srcdoc', element(10, 'iframe', { srcdoc: `<img src="${EVIL}">` })],
      ['embed src', element(10, 'embed', { src: EVIL })],
      ['object data', element(10, 'object', { data: EVIL })],
      ['meta refresh', element(10, 'meta', { 'http-equiv': 'refresh', content: `0;url=${EVIL}` })],
      ['inline style url', element(10, 'div', { style: `background:url(${EVIL})` })],
      ['link preloaded image set', element(10, 'link', { imagesrcset: `${EVIL} 1x` })],
      ['rrweb iframe source', element(10, 'iframe', { rr_src: EVIL })],
      ['rrweb image data URL naming a remote image', element(10, 'img', { [RR_DATA_URL]: EVIL })],
      [
        'rrweb canvas data URL naming a remote image',
        element(10, 'canvas', { [RR_DATA_URL]: EVIL }),
      ],
      ['inlined stylesheet text', element(10, 'link', { _cssText: `@import url(${EVIL});` })],
    ])('neutralises %s', (_name, node) => {
      const result = neutralizer()(snapshotWith(node));

      expect(serialize(result)).not.toContain('evil.example');
    });

    it('keeps the element so the layout is unchanged', () => {
      const result = neutralizer()(snapshotWith(element(10, 'img', { src: EVIL, width: '10' })));

      expect(serialize(result)).toContain('"tagName":"img"');
      expect(serialize(result)).toContain('"width":"10"');
    });

    it('keeps images from allowlisted origins and data URLs', () => {
      const result = neutralizer()(
        snapshotWith(
          element(10, 'img', { src: ALLOWED }),
          element(11, 'img', { src: 'data:image/png;base64,AAAA' }),
          element(12, 'img', { srcset: 'data:image/png;base64,AAAA 2x' })
        )
      );

      expect(serialize(result)).toContain(ALLOWED);
      expect(serialize(result)).toContain('data:image/png;base64,AAAA');
      expect(serialize(result)).toContain('data:image/png;base64,AAAA 2x');
    });

    it('does not load nested documents, stylesheets or base URLs even from allowlisted origins', () => {
      const result = neutralizer()(
        snapshotWith(
          element(10, 'iframe', { src: ALLOWED }),
          element(11, 'link', { rel: 'stylesheet', href: ALLOWED }),
          element(12, 'base', { href: 'https://cdn.shop.example/' })
        )
      );

      expect(serialize(result)).not.toContain('cdn.shop.example');
    });

    it('keeps rrweb image data URLs that really are data URLs', () => {
      const result = neutralizer()(
        snapshotWith(element(10, 'canvas', { [RR_DATA_URL]: 'data:image/png;base64,AAAA' }))
      );

      expect(serialize(result)).toContain('data:image/png;base64,AAAA');
    });

    it('is case-insensitive about tag and attribute names', () => {
      const result = neutralizer()(snapshotWith(element(10, 'IMG', { SRC: EVIL })));

      expect(serialize(result)).not.toContain('evil.example');
    });
  });

  describe('display-only URLs are left as recorded', () => {
    it('keeps links, even javascript links, which are inert under the sandbox', () => {
      const result = neutralizer()(
        snapshotWith(
          element(10, 'a', { href: EVIL }),
          element(11, 'area', { href: JAVASCRIPT_VOID })
        )
      );

      expect(serialize(result)).toContain(EVIL);
      expect(serialize(result)).toContain(JAVASCRIPT_VOID);
    });

    it('keeps the recorded page address in viewport events and the same event reference', () => {
      const meta = metaEvent(T0, EVIL);

      expect(neutralizer()(meta)).toBe(meta);
    });

    it('keeps text content that looks like CSS or a URL', () => {
      const result = neutralizer()(
        snapshotWith(element(10, 'p', {}, [textNode(11, `see url(${EVIL}) and @import "x"`)]))
      );

      expect(serialize(result)).toContain(EVIL);
    });

    it('does not touch events rrweb does not interpret', () => {
      const custom = toReplayEvent({
        type: 5,
        timestamp: T0,
        data: { tag: 'x', payload: { src: EVIL } },
      });

      expect(neutralizer()(custom)).toBe(custom);
    });

    it('returns the same event when nothing needed neutralising', () => {
      const click = clickEvent(T0);
      const harmless = snapshotWith(
        element(10, 'a', { href: EVIL }),
        element(11, 'img', { src: ALLOWED }),
        element(12, 'p', {}, [textNode(13, 'hello')])
      );
      const neutralize = neutralizer();

      expect(neutralize(click)).toBe(click);
      expect(neutralize(harmless)).toBe(harmless);
    });
  });

  describe('stylesheets', () => {
    it('neutralises style element text and remembers it for later text changes', () => {
      const neutralize = neutralizer();
      const snapshot = neutralize(
        snapshotWith(element(10, 'style', {}, [textNode(11, `.a{background:url(${EVIL})}`, true)]))
      );
      const update = neutralize(
        mutationEvent(T0 + 1, { texts: [{ id: 11, value: `@import url(${EVIL});.b{color:red}` }] })
      );

      expect(serialize(snapshot)).not.toContain('evil.example');
      expect(serialize(update)).not.toContain('evil.example');
      expect(serialize(update)).toContain('.b{color:red}');
    });

    it('leaves text changes of ordinary text nodes untouched', () => {
      const neutralize = neutralizer();
      neutralize(snapshotWith(element(10, 'p', {}, [textNode(11, 'hello')])));
      const update = mutationEvent(T0 + 1, { texts: [{ id: 11, value: `url(${EVIL})` }] });

      expect(serialize(neutralize(update))).toContain(EVIL);
    });

    it.each([
      [
        'a stylesheet rule insertion',
        { source: 8, id: 10, adds: [{ rule: `.a{background:url(${EVIL})}`, index: 0 }] },
      ],
      ['a stylesheet replace', { source: 8, id: 10, replace: `@import url(${EVIL});` }],
      [
        'a style declaration change',
        {
          source: 13,
          id: 10,
          index: [0],
          set: { property: 'background-image', value: `url(${EVIL})` },
        },
      ],
      [
        'an adopted stylesheet',
        {
          source: 15,
          id: 10,
          styleIds: [1],
          styles: [{ styleId: 1, rules: [{ rule: `.a{background:url(${EVIL})}`, index: 0 }] }],
        },
      ],
    ])('neutralises %s', (_name, data) => {
      const result = neutralizer()(toReplayEvent({ type: 3, timestamp: T0, data }));

      expect(serialize(result)).not.toContain('evil.example');
    });

    describe('CSS values that are not text', () => {
      const hostile = `@import url(${EVIL}); .a{background:url(${EVIL})}`;
      const neutralize = (data: unknown) =>
        neutralizer()(toReplayEvent({ type: 3, timestamp: T0, data }));

      it.each([
        ['a rule in a list', { source: 8, id: 10, adds: [{ rule: [hostile], index: 0 }] }],
        ['a rule in nested lists', { source: 8, id: 10, adds: [{ rule: [[hostile]], index: 0 }] }],
        [
          'a rule in an object',
          { source: 8, id: 10, adds: [{ rule: { toString: hostile }, index: 0 }] },
        ],
        ['a replace in a list', { source: 8, id: 10, replace: [hostile] }],
        ['a replaceSync in a list', { source: 8, id: 10, replaceSync: [hostile] }],
        ['a cssText in a list', { source: 8, id: 10, cssText: [hostile] }],
        [
          'a declaration value in a list',
          { source: 13, id: 10, index: [0], set: { property: 'background', value: [hostile] } },
        ],
        [
          'a rule of an adopted stylesheet in a list',
          {
            source: 15,
            id: 10,
            styleIds: [1],
            styles: [{ styleId: 1, rules: [{ rule: [hostile], index: 0 }] }],
          },
        ],
      ])('replaces %s', (_name, data) => {
        expect(serialize(neutralize(data))).not.toContain('evil.example');
      });

      it.each([5, null, undefined, ['background'], { name: 'background' }])(
        'reads the value of a declaration as CSS when its property is %p',
        (property) => {
          const result = neutralize({
            source: 13,
            id: 10,
            index: [0],
            set: { property, value: `url(${EVIL})` },
          });

          expect(serialize(result)).not.toContain('evil.example');
        }
      );

      it('keeps the null that removes a declaration, and plain rules, by reference', () => {
        const removal = toReplayEvent({
          type: 3,
          timestamp: T0,
          data: { source: 13, id: 10, index: [0], set: { property: 'color', value: null } },
        });
        const plain = toReplayEvent({
          type: 3,
          timestamp: T0,
          data: { source: 8, id: 10, adds: [{ rule: '.a{color:red}', index: 0 }] },
        });

        expect(neutralizer()(removal)).toBe(removal);
        expect(neutralizer()(plain)).toBe(plain);
      });
    });
  });

  describe('incremental events', () => {
    it('neutralises attribute changes using the tag learned from the snapshot', () => {
      const neutralize = neutralizer();
      neutralize(snapshotWith(element(10, 'link', { rel: 'stylesheet' }), element(11, 'a', {})));

      const result = neutralize(
        mutationEvent(T0 + 1, {
          attributes: [
            { id: 10, attributes: { href: EVIL } },
            { id: 11, attributes: { href: EVIL } },
          ],
        })
      );

      expect(serialize(result)).toContain('"id":10,"attributes":{"href":null}');
      expect(serialize(result)).toContain(`"id":11,"attributes":{"href":"${EVIL}"}`);
    });

    it('drops ambiguous attributes of an unknown element and keeps harmless ones', () => {
      const result = neutralizer()(
        mutationEvent(T0, {
          attributes: [
            { id: 99, attributes: { href: EVIL, src: EVIL, class: 'x', title: 'hello' } },
          ],
        })
      );

      expect(serialize(result)).toContain('"href":null');
      expect(serialize(result)).toContain('"src":null');
      expect(serialize(result)).toContain('"class":"x"');
      expect(serialize(result)).toContain('"title":"hello"');
    });

    it('neutralises style attribute maps and keeps removals', () => {
      const result = neutralizer()(
        mutationEvent(T0, {
          attributes: [
            {
              id: 99,
              attributes: {
                style: { background: `url(${EVIL})`, color: 'red', margin: false },
              },
            },
          ],
        })
      );

      expect(serialize(result)).not.toContain('evil.example');
      expect(serialize(result)).toContain('"color":"red"');
      expect(serialize(result)).toContain('"margin":false');
    });

    it('neutralises nodes added by a mutation', () => {
      const result = neutralizer()(
        mutationEvent(T0, {
          adds: [
            {
              parentId: 4,
              nextId: null,
              node: element(20, 'div', {}, [element(21, 'img', { src: EVIL })]),
            },
          ],
        })
      );

      expect(serialize(result)).not.toContain('evil.example');
      expect(serialize(result)).toContain('"tagName":"img"');
    });

    it('uses tags of nodes added earlier by a mutation for later attribute changes', () => {
      const neutralize = neutralizer();
      neutralize(
        mutationEvent(T0, { adds: [{ parentId: 4, nextId: null, node: element(30, 'link', {}) }] })
      );

      const result = neutralize(
        mutationEvent(T0 + 1, { attributes: [{ id: 30, attributes: { href: EVIL } }] })
      );

      expect(serialize(result)).toContain('"href":null');
    });
  });

  describe('non-DOM payloads', () => {
    it('neutralises image arguments of canvas commands and keeps data URLs', () => {
      const result = neutralizer()(
        toReplayEvent({
          type: 3,
          timestamp: T0,
          data: {
            source: 9,
            id: 5,
            type: 0,
            commands: [
              { property: 'drawImage', args: [{ rr_type: 'HTMLImageElement', src: EVIL }, 0, 0] },
              {
                property: 'drawImage',
                args: [{ rr_type: 'HTMLImageElement', src: 'data:image/png;base64,AAAA' }, 0, 0],
              },
            ],
          },
        })
      );

      expect(serialize(result)).not.toContain('evil.example');
      expect(serialize(result)).toContain('data:image/png;base64,AAAA');
    });

    it('neutralises a font URL but keeps font bytes', () => {
      const neutralize = neutralizer();

      const remote = neutralize(
        toReplayEvent({
          type: 3,
          timestamp: T0,
          data: { source: 10, family: 'x', fontSource: EVIL, buffer: false },
        })
      );
      const bytes = neutralize(
        toReplayEvent({
          type: 3,
          timestamp: T0,
          data: { source: 10, family: 'x', fontSource: '[1,2,3]', buffer: true },
        })
      );

      expect(serialize(remote)).not.toContain('evil.example');
      expect(serialize(bytes)).toContain('[1,2,3]');
    });

    it('neutralises the URL of an asset event', () => {
      const result = neutralizer()(
        toReplayEvent({
          type: 7,
          timestamp: T0,
          data: { url: EVIL, payload: { status: 'captured' } },
        })
      );

      expect(serialize(result)).not.toContain('evil.example');
    });
  });

  describe('hostile document', () => {
    it('leaves no remote URL anywhere in a snapshot built to fetch on every path', () => {
      const result = neutralizer()(
        fullSnapshotEvent(T0, [
          element(2, 'html', {}, [
            element(3, 'head', {}, [
              element(4, 'style', {}, [
                textNode(5, `@import url(${EVIL});.x{background:url(${EVIL})}`, true),
              ]),
              element(6, 'link', { rel: 'stylesheet', href: EVIL }),
              element(7, 'base', { href: EVIL }),
            ]),
            element(8, 'body', { background: EVIL }, [
              element(9, 'img', { src: EVIL, srcset: `${EVIL} 2x`, onerror: 'steal()' }),
              element(10, 'img', { src: '/relative.png' }),
              element(11, 'div', { style: `background-image:url(${EVIL})` }),
              element(12, 'iframe', { src: EVIL, srcdoc: `<img src="${EVIL}">` }),
              element(13, 'video', { poster: EVIL, src: EVIL }),
              element(14, 'object', { data: EVIL }),
              element(15, 'svg', {}, [
                element(16, 'image', { 'xlink:href': EVIL }),
                element(17, 'use', { href: EVIL }),
              ]),
            ]),
          ]),
        ])
      );

      expect(serialize(result)).not.toMatch(/evil\.example|relative\.png/);
    });
  });

  describe('purity', () => {
    it('does not mutate the event it is given', () => {
      const event = snapshotWith(element(10, 'img', { src: EVIL }));
      const before = serialize(event);

      neutralizer()(event);

      expect(serialize(event)).toBe(before);
    });
  });

  describe('canvas arguments', () => {
    const canvasEvent = (args: unknown[]) =>
      toReplayEvent({
        type: 3,
        timestamp: T0,
        data: { source: 9, id: 1, type: 0, property: 'drawImage', args },
      });

    it.each(['WebSocket', 'EventSource', 'Audio', 'Worker'])(
      'does not let a recording construct a %s',
      (name) => {
        const result = neutralizer()(
          canvasEvent([{ rr_type: name, args: ['wss://evil.example/x'] }, 1, 2])
        );

        expect(serialize(result)).not.toContain(name);
        expect(serialize(result)).not.toContain('evil.example');
        expect(serialize(result)).toContain('[null,1,2]');
      }
    );

    it('removes a hostile constructor nested inside an allowed one', () => {
      const result = neutralizer()(
        canvasEvent([
          {
            rr_type: 'ImageBitmap',
            args: [{ rr_type: 'WebSocket', args: ['wss://evil.example'] }],
          },
        ])
      );

      expect(serialize(result)).not.toContain('WebSocket');
    });

    it('keeps every argument shape the recorder emits, by reference', () => {
      const event = canvasEvent([
        { rr_type: 'Uint8Array', args: [[1, 2, 3]] },
        {
          rr_type: 'ImageData',
          args: [{ rr_type: 'Uint8ClampedArray', args: [[0, 0, 0, 0]] }, 1, 1],
        },
        { rr_type: 'ArrayBuffer', base64: 'AAAA' },
        { rr_type: 'WebGLBuffer', index: 0 },
        { rr_type: 'ImageBitmap', args: [{ rr_type: 'Blob', data: [] }] },
        'data:image/png;base64,AAAA',
      ]);

      expect(neutralizer()(event)).toBe(event);
    });
  });

  describe('bypass attempts', () => {
    const attributeChange = (id: number, attributes: Record<string, unknown>) =>
      mutationEvent(T0 + 1, { attributes: [{ id, attributes }] });

    describe('attribute values that are not text', () => {
      it.each([
        ['an array src', element(10, 'img', { src: [EVIL] })],
        ['an array srcdoc', element(10, 'iframe', { srcdoc: [`<img src="${EVIL}">`] })],
        ['a nested array style', element(10, 'div', { style: [[`background:url(${EVIL})`]] })],
        ['an array style', element(10, 'div', { style: [`background:url(${EVIL})`] })],
        ['an object style value', element(10, 'div', { style: { background: [{ x: EVIL }] } })],
        ['an array href on a link', element(10, 'link', { href: [EVIL] })],
        ['an array _cssText', element(10, 'style', { _cssText: [`@import url(${EVIL});`] })],
      ])('does not let %s through', (_name, node) => {
        expect(serialize(neutralizer()(snapshotWith(node)))).not.toContain('evil.example');
      });

      it('keeps attribute values that are not text and cannot fetch', () => {
        const result = neutralizer()(
          snapshotWith(element(10, 'input', { checked: true, [RR_SCROLL_TOP]: 12 }))
        );

        expect(serialize(result)).toContain('"checked":true');
        expect(serialize(result)).toContain('"rr_scrollTop":12');
      });
    });

    describe('documents loaded as data URLs', () => {
      it('does not load an HTML data URL into an iframe whose tag is not known', () => {
        const result = neutralizer()(
          attributeChange(99, { src: 'data:text/html,<img src=https://evil.example/x>' })
        );

        expect(serialize(result)).not.toContain('evil.example');
        expect(serialize(result)).toContain('"src":null');
      });

      it('does not load an HTML data URL as an image', () => {
        const result = neutralizer()(
          snapshotWith(element(10, 'img', { src: 'data:text/html,<p>x</p>' }))
        );

        expect(serialize(result)).not.toContain('data:text/html');
      });
    });

    describe('meta refresh', () => {
      it.each([
        ['without url=', { 'http-equiv': 'refresh', content: '0; https://evil.example/x' }],
        ['with a delay only', { 'http-equiv': 'REFRESH', content: '5' }],
        ['in another letter case', { 'HTTP-EQUIV': 'Refresh', content: '0;url=/x' }],
      ])('loses its http-equiv %s', (_name, attributes) => {
        const result = neutralizer()(snapshotWith(element(10, 'meta', attributes)));

        expect(serialize(result).toLowerCase()).not.toContain('http-equiv');
      });

      it('loses http-equiv whatever element the change names', () => {
        const unknown = neutralizer()(attributeChange(99, { 'http-equiv': 'refresh' }));
        const neutralize = neutralizer();
        neutralize(snapshotWith(element(10, 'div')));
        const known = neutralize(attributeChange(10, { 'http-equiv': 'refresh' }));

        expect(serialize(unknown)).toContain('"http-equiv":null');
        expect(serialize(known)).toContain('"http-equiv":null');
      });

      it('keeps the other attributes of a meta element', () => {
        const result = neutralizer()(
          snapshotWith(element(10, 'meta', { name: 'viewport', content: 'width=device-width' }))
        );

        expect(serialize(result)).toContain('"content":"width=device-width"');
      });
    });

    describe('srcset', () => {
      it.each([
        ['a second candidate after a comma and a space', `data:image/png;base64,AAAA, ${EVIL} 1x`],
        ['a second candidate after a bare comma', `data:image/png;base64,AAAA,${EVIL}`],
        ['a trailing comma', 'data:image/png;base64,AAAA,'],
        ['a second data candidate', 'data:image/png;base64,AAAA 1x, data:image/png;base64,BBBB 2x'],
      ])('is dropped for %s', (_name, srcset) => {
        const result = neutralizer()(snapshotWith(element(10, 'img', { srcset })));

        expect(serialize(result)).not.toContain('evil.example');
        expect(serialize(result)).not.toContain('"srcset"');
      });
    });

    describe('CSS in style elements', () => {
      const withStyle = (...children: unknown[]) =>
        snapshotWith(element(10, 'style', {}, children));

      it('neutralises text under a style element without the isStyle flag', () => {
        const result = neutralizer()(withStyle(textNode(11, `@import url(${EVIL});.a{color:red}`)));

        expect(serialize(result)).not.toContain('evil.example');
        expect(serialize(result)).toContain('.a{color:red}');
      });

      it('neutralises text under an SVG style element', () => {
        const result = neutralizer()(
          snapshotWith(
            element(10, 'svg', {}, [
              element(11, 'style', {}, [textNode(12, `.a{fill:url(${EVIL})}`)]),
            ])
          )
        );

        expect(serialize(result)).not.toContain('evil.example');
      });

      it('neutralises text added under a style element, and its later changes', () => {
        const neutralize = neutralizer();
        neutralize(withStyle());

        const added = neutralize(
          mutationEvent(T0 + 1, {
            adds: [{ parentId: 10, nextId: null, node: textNode(12, `@import url(${EVIL});`) }],
          })
        );
        const changed = neutralize(
          mutationEvent(T0 + 2, {
            texts: [{ id: 12, value: `@import url(${EVIL});.b{color:red}` }],
          })
        );

        expect(serialize(added)).not.toContain('evil.example');
        expect(serialize(changed)).not.toContain('evil.example');
        expect(serialize(changed)).toContain('.b{color:red}');
      });

      it('neutralises text added before the style element that holds it', () => {
        const result = neutralizer()(
          mutationEvent(T0, {
            adds: [
              { parentId: 10, nextId: null, node: textNode(12, `@import url(${EVIL});`) },
              { parentId: 4, nextId: null, node: element(10, 'style') },
            ],
          })
        );

        expect(serialize(result)).not.toContain('evil.example');
      });

      it('neutralises text nested in an element added by a mutation', () => {
        const result = neutralizer()(
          mutationEvent(T0, {
            adds: [
              {
                parentId: 4,
                nextId: null,
                node: element(20, 'style', {}, [textNode(21, `@import url(${EVIL});`)]),
              },
            ],
          })
        );

        expect(serialize(result)).not.toContain('evil.example');
      });

      it('neutralises text whose parent is not known', () => {
        const result = neutralizer()(
          mutationEvent(T0, {
            adds: [{ parentId: 77, nextId: null, node: textNode(12, `@import url(${EVIL});`) }],
          })
        );

        expect(serialize(result)).not.toContain('evil.example');
      });

      it('does not read an ordinary paragraph as CSS', () => {
        const neutralize = neutralizer();
        const snapshot = snapshotWith(element(10, 'p', {}, [textNode(11, 'url(x)')]));

        expect(serialize(neutralize(snapshot))).toContain('url(x)');
      });

      it('drops a change of style text that is not text', () => {
        const neutralize = neutralizer();
        neutralize(withStyle(textNode(11, '.a{}')));

        const result = neutralize(
          mutationEvent(T0 + 1, { texts: [{ id: 11, value: [`@import url(${EVIL});`] }] })
        );

        expect(serialize(result)).not.toContain('evil.example');
      });
    });

    describe('shapes that imitate another payload', () => {
      it('treats an attribute change by the element it names, not by the tag it declares', () => {
        const neutralize = neutralizer();
        neutralize(snapshotWith(element(10, 'link', { rel: 'stylesheet' })));

        const result = neutralize(
          mutationEvent(T0 + 1, {
            attributes: [
              { id: 10, type: 2, tagName: 'a', attributes: { href: EVIL } },
              { id: 10, tagName: null, attributes: { href: EVIL } },
            ],
          })
        );

        expect(serialize(result)).not.toContain('evil.example');
      });

      it('treats a style text change by its node, not by the keys it carries', () => {
        const neutralize = neutralizer();
        neutralize(snapshotWith(element(10, 'style', {}, [textNode(11, '.a{}')])));

        const result = neutralize(
          mutationEvent(T0 + 1, {
            texts: [{ id: 11, property: 0, value: `@import url(${EVIL});` }],
          })
        );

        expect(serialize(result)).not.toContain('evil.example');
      });

      it('removes a hostile constructor from an argument that also carries other keys', () => {
        const result = neutralizer()(
          toReplayEvent({
            type: 3,
            timestamp: T0,
            data: {
              source: 9,
              id: 5,
              type: 0,
              commands: [
                {
                  property: 'drawImage',
                  args: [
                    {
                      id: 999,
                      value: '',
                      rr_type: 'Promise',
                      args: [{ id: 998, value: '', rr_type: 'Function', args: ['alert(1)'] }],
                    },
                    { rr_type: ['WebSocket'], args: [`wss://${'evil.example'}`] },
                  ],
                },
              ],
            },
          })
        );

        expect(serialize(result)).not.toContain('Promise');
        expect(serialize(result)).not.toContain('WebSocket');
        expect(serialize(result)).not.toContain('Function');
      });
    });

    describe('the order rrweb applies a mutation in', () => {
      it('uses the tag of an element added in the same mutation as an attribute change', () => {
        const neutralize = neutralizer();
        neutralize(snapshotWith(element(10, 'a', { href: '/x' })));

        const result = neutralize(
          mutationEvent(T0 + 1, {
            removes: [{ parentId: 4, id: 10 }],
            adds: [{ parentId: 4, nextId: null, node: element(10, 'link', { rel: 'stylesheet' }) }],
            attributes: [{ id: 10, attributes: { href: EVIL } }],
          })
        );

        expect(serialize(result)).not.toContain('evil.example');
      });

      it('forgets the tag of a removed element', () => {
        const neutralize = neutralizer();
        neutralize(snapshotWith(element(10, 'a', {})));
        neutralize(mutationEvent(T0 + 1, { removes: [{ parentId: 4, id: 10 }] }));

        const result = neutralize(attributeChange(10, { href: EVIL, src: EVIL }));

        expect(serialize(result)).not.toContain('evil.example');
      });
    });

    describe('stylesheet payloads', () => {
      it('neutralises a replaceSync stylesheet', () => {
        const result = neutralizer()(
          toReplayEvent({
            type: 3,
            timestamp: T0,
            data: { source: 8, id: 10, replaceSync: `@import url(${EVIL});.a{color:red}` },
          })
        );

        expect(serialize(result)).not.toContain('evil.example');
        expect(serialize(result)).toContain('.a{color:red}');
      });
    });

    describe('SVG presentation attributes', () => {
      const PAINT_ATTRIBUTES = [
        'fill',
        'stroke',
        'filter',
        'clip-path',
        'mask',
        'marker-start',
        'marker-mid',
        'marker-end',
        'cursor',
      ];

      it.each(PAINT_ATTRIBUTES)('does not load a remote resource named by %s', (name) => {
        const result = neutralizer()(
          snapshotWith(element(10, 'path', { [name]: `url(${EVIL}#a) red` }))
        );

        expect(serialize(result)).not.toContain('evil.example');
      });

      it.each(PAINT_ATTRIBUTES)('does so in a change of %s as well', (name) => {
        const neutralize = neutralizer();
        neutralize(snapshotWith(element(10, 'path')));

        const result = neutralize(
          mutationEvent(T0 + 1, {
            attributes: [{ id: 10, attributes: { [name]: `url(${EVIL}#a)` } }],
          })
        );

        expect(serialize(result)).not.toContain('evil.example');
      });

      it('keeps colours and references to the document itself', () => {
        const result = neutralizer()(
          snapshotWith(
            element(10, 'path', {
              fill: 'url(#gradient) red',
              stroke: '#336699',
              filter: 'url(#blur)',
            })
          )
        );

        expect(serialize(result)).toContain('url(#gradient) red');
        expect(serialize(result)).toContain('#336699');
        expect(serialize(result)).toContain('url(#blur)');
      });

      it('keeps an allowed origin and drops a value that is not text', () => {
        const result = neutralizer()(
          snapshotWith(
            element(10, 'rect', { fill: `url(${ALLOWED})` }),
            element(11, 'rect', { fill: [`url(${EVIL})`] })
          )
        );

        expect(serialize(result)).toContain(ALLOWED);
        expect(serialize(result)).not.toContain('evil.example');
      });

      it('replaces a cursor image and keeps the fallback cursor', () => {
        const result = neutralizer()(
          snapshotWith(element(10, 'circle', { cursor: `url(${EVIL}), auto` }))
        );

        expect(serialize(result)).toContain('none, auto');
      });
    });

    describe('URL fields of non-DOM payloads that are not text', () => {
      const canvasWith = (argument: unknown) =>
        toReplayEvent({
          type: 3,
          timestamp: T0,
          data: {
            source: 9,
            id: 5,
            type: 0,
            commands: [{ property: 'drawImage', args: [argument, 0, 0] }],
          },
        });

      it.each([
        ['an array', [EVIL]],
        ['a nested array', [[EVIL]]],
        ['an object', { href: EVIL }],
        ['a number', 7],
        ['null', null],
      ])('replaces an image source that is %s', (_name, src) => {
        const result = neutralizer()(canvasWith({ rr_type: 'HTMLImageElement', src }));

        expect(serialize(result)).not.toContain('evil.example');
        expect(serialize(result)).toContain('"src":"about:blank"');
      });

      it('replaces the url of an asset event that is not text', () => {
        const result = neutralizer()(
          toReplayEvent({ type: 7, timestamp: T0, data: { url: [EVIL], payload: {} } })
        );

        expect(serialize(result)).not.toContain('evil.example');
      });

      it('replaces a font source that is not text, and keeps font bytes', () => {
        const neutralize = neutralizer();
        const font = (data: Record<string, unknown>) =>
          toReplayEvent({ type: 3, timestamp: T0, data: { source: 10, family: 'x', ...data } });

        expect(serialize(neutralize(font({ fontSource: [EVIL] })))).not.toContain('evil.example');
        expect(serialize(neutralize(font({ buffer: true, fontSource: 'AAAA' })))).toContain('AAAA');
      });

      it('leaves a payload without the field alone', () => {
        const event = canvasWith({ rr_type: 'ArrayBuffer', base64: 'AAAA' });

        expect(neutralizer()(event)).toBe(event);
      });
    });
  });
});

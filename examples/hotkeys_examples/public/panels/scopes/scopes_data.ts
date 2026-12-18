/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import dedent from 'dedent';

export type ScopeId = 'global' | 'app' | 'context' | 'focus';

/** The items of the list in the picture. */
export const LIST_ITEMS = ['Alpha', 'Bravo', 'Charlie', 'Delta'] as const;

/**
 * The moments of one walk through Kibana that the illustration's timeline shows, in order. The user
 * starts in Dashboards, opens Discover, opens a notes flyout there, closes it, and leaves Discover.
 */
export const MOMENTS = [
  'In Dashboards',
  'Open Discover',
  'Open notes',
  'Close notes',
  'Leave Discover',
] as const;

export interface ScopeInfo {
  id: ScopeId;
  title: string;
  /** What to pass to `register`. */
  option: string;
  registered: string;
  active: string;
  unregistered: string;
  /** Whether the hotkey can fire at each of the {@link MOMENTS}. */
  activeAt: readonly boolean[];
  /** The hotkey only fires while focus is in an element, on top of being active. */
  needsFocus?: boolean;
  /** What the user can do with the picture for this scope. */
  tryIt: string;
  code: string;
}

export const SCOPES: readonly ScopeInfo[] = [
  {
    id: 'global',
    title: 'Global: everywhere in Kibana',
    option: "scope: 'global'",
    registered: 'When your plugin starts, so it lives for the whole session.',
    active: 'Whichever app the user is in.',
    unregistered: 'Never, unless you call handle.unregister().',
    activeAt: [true, true, true, true, true],
    tryIt: 'Press the global hotkey from any page. It also works in other apps, such as Discover.',
    code: dedent`
      // In your plugin's start()
      core.hotkeys.register({
        id: 'myPlugin:sayHello',
        keys: 'Mod+Shift+G',
        label: 'Say hello from anywhere',
        scope: 'global',
        handler: () => core.notifications.toasts.addInfo('Hello'),
      });
    `,
  },
  {
    id: 'app',
    title: 'App: only while the user is in one app',
    option: "scope: 'app', appId: 'discover'  (or forApp)",
    registered: 'When the app mounts.',
    active:
      'Only while the user is in that app. Moving to another app switches it off without unregistering it. If a global hotkey uses the same keys, the app one wins in its app.',
    unregistered: 'When the app unmounts, by calling dispose().',
    activeAt: [false, true, true, true, false],
    tryIt:
      'This layer is illustrated only. Select it to close the notes flyout and put focus back in the app.',
    code: dedent`
      core.application.register({
        id: 'discover',
        title: 'Discover',
        mount: async (params) => {
          const [coreStart] = await core.getStartServices();

          // Adds scope: 'app' and appId: 'discover' to everything registered
          const hotkeys = coreStart.hotkeys.forApp('discover');
          hotkeys.register({
            id: 'discover:save',
            keys: 'Mod+S',
            label: 'Save search',
            handler: saveSearch,
          });

          // ...render the app into params.element

          return () => hotkeys.dispose();
        },
      });
    `,
  },
  {
    id: 'context',
    title: 'Context: while a component is mounted',
    option: "scope: 'context'  (the default)",
    registered: 'When the component mounts.',
    active:
      'For as long as it is registered. It listens on the whole page, so it fires wherever focus is, not only inside the component.',
    unregistered: 'When the component unmounts: unregister in the effect cleanup.',
    activeAt: [false, false, true, false, false],
    tryIt:
      'The hotkey is registered while the flyout is open, so it closes the flyout and returns you to the app, and it is gone from the cheat sheet afterwards.',
    code: dedent`
      const NotesFlyout = ({ onClose }) => {
        const { hotkeys } = useKibana().services;

        useEffect(() => {
          const handle = hotkeys.register({
            id: 'myPlugin:closeNotes',
            keys: 'Escape',
            label: 'Close the notes flyout',
            scope: 'context',
            handler: onClose,
          });
          return () => handle.unregister();
        }, [hotkeys, onClose]);

        return <EuiFlyout onClose={onClose}>...</EuiFlyout>;
      };
    `,
  },
  {
    id: 'focus',
    title: 'Focus: only while an element has focus',
    option: 'target: element',
    registered: 'When the component mounts, like a context hotkey.',
    active:
      'Only while focus is inside the element. target is not a fourth scope: it narrows where a hotkey listens, and scope still decides when it is registered.',
    unregistered: 'When the component unmounts.',
    activeAt: [false, false, true, false, false],
    needsFocus: true,
    tryIt:
      'Select the list, then press J and K. With focus anywhere else they do nothing. Turn on "Listen on the whole page" to see them fire wherever focus is.',
    code: dedent`
      const [list, setList] = useState<HTMLElement | null>(null);

      useEffect(() => {
        // A null target registers nothing, so this waits for the list to mount.
        const handle = hotkeys.register({
          id: 'myPlugin:selectNext',
          keys: 'J',
          label: 'Select the next item',
          target: list,
          handler: selectNext,
        });
        return () => handle.unregister();
      }, [hotkeys, list, selectNext]);

      return <div ref={setList} tabIndex={0}>...</div>;
    `,
  },
];

export const getScope = (id: ScopeId): ScopeInfo => SCOPES.find((scope) => scope.id === id)!;

/** The scopes from the outermost to the innermost: each one is inside the one before it. */
export const SCOPE_ORDER: readonly ScopeId[] = ['global', 'app', 'context', 'focus'];

/** The short name of each scope, for sentences. */
export const SCOPE_NAMES: Record<ScopeId, string> = {
  global: 'Global',
  app: 'App',
  context: 'Context',
  focus: 'Focus',
};

/**
 * The scopes whose hotkeys can fire while the user is in `id`: that one and every one around it.
 * Going deeper never switches an outer scope off.
 */
export const getActiveScopes = (id: ScopeId): readonly ScopeId[] =>
  SCOPE_ORDER.slice(0, SCOPE_ORDER.indexOf(id) + 1);

const joinNames = (names: readonly string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.slice(-1)}`;

/** What stays active around a scope, and which one runs when they share keys. */
export const describeActiveScopes = (id: ScopeId): { alsoActive: string; sameKeys?: string } => {
  const outer = getActiveScopes(id).slice(0, -1);

  if (outer.length === 0) {
    return {
      alsoActive:
        'Nothing: it is the outermost scope. Select a box inside it to see what stays active.',
    };
  }

  return {
    alsoActive: `${joinNames(outer.map((scope) => SCOPE_NAMES[scope]))} hotkeys stay active. Going deeper never switches an outer scope off.`,
    sameKeys: `${SCOPE_NAMES[id]} runs and the outer ones do not, for as long as it is registered. When it goes away they get the keys back.`,
  };
};

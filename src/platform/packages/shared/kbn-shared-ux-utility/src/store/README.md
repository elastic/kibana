# Store (`useCreateStore`)

A tiny, typed state container built on React's `useReducer` suited for managing internal component state. You describe your state and a map of reducers,
and get back the current `state` plus a stable `actions` object with one typed function per reducer.
Optionally, you can declare **derivatives**: state keys the store computes for you from the rest of the state.

There are no selectors, middleware or persistence, just reducers and (optionally) derived state.

## Usage

```tsx
import { useCreateStore } from '@kbn/shared-ux-utility';

interface CounterState {
  count: number;
}

// Define reducers at module scope (or wrap them in `useMemo`), see "Things to know".
const reducers = {
  // A reducer with a payload: the second argument becomes the action's argument.
  setCount: (state: CounterState, count: number) => ({ ...state, count }),
  // A reducer without a payload: the action takes no arguments.
  reset: () => ({ count: 0 }),
};

function Counter() {
  const { state, actions } = useCreateStore({ initialState: { count: 0 }, reducers });

  return (
    <>
      <button onClick={() => actions.setCount(state.count + 1)}>{state.count}</button>
      <button onClick={actions.reset}>Reset</button>
    </>
  );
}
```

Reducers must return a **new** state object. Mutating `state` will not trigger a re-render. The hook is agnostic about how you produce the new state, plain spreads and `immer`'s `produce` both work.

### Derived state

Pass `derivatives` to keep computed values out of your reducers. Each derivative owns one state key:

```tsx
import { useCreateStore, type StoreDerivative } from '@kbn/shared-ux-utility';

interface State {
  count: number;
  readonly doubled: number; // owned by the derivative below
}

const reducers = {
  increment: (state: State) => ({ ...state, count: state.count + 1 }),
};

const derivatives: Array<StoreDerivative<State, keyof State>> = [
  { key: 'doubled', compute: (state) => state.count * 2 },
];

const { state, actions } = useCreateStore({
  initialState: { count: 1, doubled: 0 },
  reducers,
  derivatives,
});

state.doubled; // 2, seeded before the first render
actions.increment();
state.doubled; // 4, recomputed after the reducer ran
```

- Derivatives are applied to the initial state and again after **every** reducer invocation.
- They run in array order, so a derivative can read the result of the ones before it.
- Whatever a reducer writes to a derived key is overwritten, treat those keys as read-only in reducers.
- `compute` must be pure.
- `applyStoreDerivatives(state, derivatives)` is exported if you need the same computation outside the hook
  (for example to unit test your derivatives).

### Sharing the store through context

The store lives in the component that calls `useCreateStore`. To share it, put `{ state, actions }` in a context.

```tsx
const StoreContext = createContext<{ state: State; actions: Actions } | null>(null);

export function Provider({ children }: PropsWithChildren) {
  const reducers = useMemo(() => createStoreReducers(), []);
  const { state, actions } = useCreateStore({ initialState, reducers });
  const value = useMemo(() => ({ state, actions }), [state, actions]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}
```

Use `ActionsFromReducers<typeof reducers>` to type the `actions` of your context. See
`shared-ux/document_data_cascade/impl/src/store_provider/index.tsx` and
`kbn-cps-utils/components/project_picker_update/state/index.tsx` for complete examples.

## API

### `useCreateStore({ initialState, reducers, derivatives? })`

Returns `{ state, actions }`.

| Prop           | Description                                                                                     |
| -------------- | ----------------------------------------------------------------------------------------------- |
| `initialState` | The initial state object.                                                                       |
| `reducers`     | A map of `(state, payload?) => newState` functions. Each key becomes a function on `actions`.   |
| `derivatives`  | Optional `Array<StoreDerivative>` of computed state keys, see [Derived state](#derived-state).  |

### Types

- `StoreReducer<State, Payload = void>`: `(state, payload) => State`. Use `void` (or omit the parameter) for no payload.
- `ReducersMap<State>`: a record of `StoreReducer`s.
- `ActionsFromReducers<Reducers>`: the `actions` type derived from a reducers map.
- `StoreDerivative<State, Key>`: `{ key, compute(state) => State[Key] }`.
- `CreateStoreProps<State, Reducers>`: the props accepted by `useCreateStore`.

## Things to know

- **`initialState` is read once**, on the first render. Later changes to it are ignored. To reset the store,
  dispatch a reducer that does it (the data cascade uses a `_setStoreState` reducer for this).
- **Keep `reducers` and `derivatives` referentially stable** (module scope or `useMemo`). They are dependencies of the
  internal reducer, so a new identity every render rebuilds it on every render.
- **`actions` is stable and built once from the first `reducers` map.** Reducers added to the map later do not
  get an action, so don't build the map dynamically.
- Dispatching a type that has no matching reducer returns the current state unchanged.
- State updates follow `useReducer` semantics: they are batched and applied on the next render, so read the
  updated value from `state` in the next render, not right after calling an action.

## When not to use it

If you need selector-based subscriptions (to avoid re-rendering every consumer on any state change), middleware,
async orchestration, or persistence, reach for a dedicated state library instead. Every consumer of a context built
from this store re-renders whenever any part of the state changes.

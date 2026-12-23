# State-action machines in Kibana Core

Use a state-action machine when the outcome of a call decides what happens next: retry, change
course or stop. If only the order of calls matters, or a loop repeats one call and takes no
decision on its response, a plain function is clearer.

Core uses state-action machines for control flow that talks to Elasticsearch, waits, retries and
must stay correct while doing so: the Elasticsearch version check (`nodes_version.ts`,
`clock_skew.ts`), saved object migrations, and the event bus. This page explains the idea they
share and how to write a new machine so the next reader can follow it, change it, and convince
themselves it is still correct. The idea comes from Leslie Lamport's [*Computation and State
Machines*][paper] (2008); section numbers below refer to it.

## The idea

**A computation is a sequence of steps.** Each step is a triple ⟨s, α, t⟩: in state s, action α
was performed, and it led to state t (§2.1). A state-action machine *generates* such sequences: it
is given by its initial states and the set of allowed steps (§2.2). Code is one way of describing
the machine; reason about the steps it takes, not the syntax that produces them (§3).

**The state is everything the next step depends on, besides the action's response.** That includes
the data and the control point, Lamport's program counter `pc` (§2.2, §4), which we call
`controlState`. Think of the allowed steps as cases of a `switch` on `controlState`: each case says
when a step is enabled and how it updates the state (§4, §5.1.3). Don't let a step read changing
inputs from closures, module scope or shared objects: its behavior then depends on something no
reader, test or invariant can see. Fixed configuration is fine. How much counts as one step is a
design decision: "Errors in concurrent programs often arise because what the programmer thinks of
as a single step is actually executed as multiple steps" (§3).

**Invariants are checked one step at a time.** An *invariant* is a check on a single state that
holds in every reachable state. To show that a property P always holds, find a check Inv strong
enough to imply P (I3), that holds in the initial state (I1), and that every step from *any* state
satisfying it, reachable or not, preserves (I2); then both hold in every reachable state (§5.1.1).
You never reason about a whole run or an interleaving: for each control state, assume what must be
true there and show every step out of it establishes what must be true at its target. Writing down,
for each control state, what must be true of its data there is the Floyd–Hoare method (§5.1.3).
Invariants show that nothing bad happens; they say nothing about progress, which may need further
assumptions such as fairness (§5).

## The driver

```ts
type Action<R> = (signal?: AbortSignal) => Promise<R>;
type ActionResult<R> =
  | { ok: true; value: R; completedAt: number }       // completedAt: ms, monotonic
  | { ok: false; error: Error; completedAt: number };
interface Step<S, E> { state: S; event: E; wait: number }  // wait: ms
interface StateActionMachine<S, R, E> {
  initialState: S;
  next: (state: S) => Action<R> | null;                      // the action to run in s; null = done
  model: (state: S, result: ActionResult<R>) => Step<S, E>;  // what that result leads to
}
```

`S` is the state, `R` what the action resolves with, `E` the machine's report of each step. An
action that resolves, even with an expected failure such as `{ type: 'retryable' }`, gives
`ok: true`; only a rejection or a synchronous throw gives `ok: false`. A small machine and its
caller (inside an async function, with `ping`, `signal` and `logger` supplied; `run` and
`realClock` come from the driver):

```ts
type State = { controlState: 'PING'; failures: number } | { controlState: 'UP' | 'GAVE_UP' };
type Event = { type: 'up' } | { type: 'retrying'; failures: number } | { type: 'gaveUp' };

type Pong = { type: 'pong' } | { type: 'unavailable' };

const pingMachine = (ping: Action<Pong>): StateActionMachine<State, Pong, Event> => ({
  initialState: { controlState: 'PING', failures: 0 },
  next: (s) => (s.controlState === 'PING' ? ping : null),
  model: (s, result) => {
    if (s.controlState !== 'PING') throw new Error(`no step in ${s.controlState}`);
    if (!result.ok) throw result.error; // a rejected action is a bug: end the run (rule 8)
    if (result.value.type === 'pong') {
      return { state: { controlState: 'UP' }, event: { type: 'up' }, wait: 0 };
    }
    const failures = s.failures + 1;
    return failures < 3
      ? { state: { controlState: 'PING', failures }, event: { type: 'retrying', failures }, wait: 1000 }
      : { state: { controlState: 'GAVE_UP' }, event: { type: 'gaveUp' }, wait: 0 };
  },
});

for await (const { event } of run(pingMachine(ping), realClock, signal)) logger.debug(event.type);
```

It shows a state union, an expected failure as a typed outcome, a bug ending the run, a retry as a
step back to the same control state, a report in `event`, a delay in `wait`, termination by `next`
returning `null`, and the loop that consumes the steps. The first yield is the initial state, with
event `{ type: 'initial' }`, before any action runs.

`run(machine, clock, signal)` is an async generator. It first yields
`{ state: initialState, event: { type: 'initial' }, wait: 0 }`. When resumed, it returns the
current state if `signal` has aborted; otherwise it calls `next(state)` *before* waiting, and
returns the state if that is `null`. Otherwise it sleeps for a positive `wait`, runs the action
through `attempt(action, clock.now, signal)` (a rejection becomes `{ ok: false, error }`; both
responses are stamped with `completedAt`), passes the response to `model` and yields the new step. If
`signal` aborts during the sleep or while an action is in flight, `run` returns the last state and
drops any late response without calling `model`; the action's external effects are not undone, and
an in-flight action must settle first. A throw in `next` or `model` rejects the generator and ends
the run. The caller logs the yielded `event`s; nothing in the machine logs directly.

The consumer paces the run: after a yield nothing happens until the consumer asks for the next
step, and `wait` counts from that request, not from `completedAt`. Keep the loop body quick and
never pace a machine from it; use `wait`. Leaving the loop early ends the machine. Tests use this
to take a fixed number of steps (`take(run(…), n)`) on virtual time (`virtualClock()`).

**Vocabulary.** A *transition* is `model` for one control state. The action's *response* is the
`ActionResult` the driver passes to `model` (the parameter is called `result`);
an *outcome* is the typed value inside it. An *edge* is a pair of control states a transition may
connect.

### How it maps to the paper

| Lamport | Driver |
|---|---|
| state s, control point `pc` | `S`, usually a union discriminated by `controlState` |
| initial states | `initialState` |
| action α | the `Action` that `next(s)` returns; it performs I/O. Selecting it is pure |
| step ⟨s, α, t⟩ | t = `model(s, r).state` for a response r of that action. `next` and `model` are deterministic: one action per state, one successor per response. The environment chooses the response, so in Lamport's terms the machine is nondeterministic (§2.2): different responses from the same s can lead to different t, and every invariant must hold for all of them |
| a finite behavior ends when no step is enabled (§2.2) | `next(state)` returns `null`. An abort also ends a run, in a state that may still have successors |
| ⟨⊥, s₁⟩ → ⟨α₁, s₂⟩ → … (§2.1) | `{ type: 'initial' }`, then `{ state, event }`. An analogy: `event` is the machine's own report of the step, not α and not state. The driver calls this pair `AugmentedState`; the term is not Lamport's |

The paper ignores physical time (§5.2.3, footnote 5); `wait` and `completedAt` are the driver's.
Mind the names: the driver's `next(state)` only selects the action, while Lamport's `Next` is the
whole relation. `SUCCESSORS` (rule 1) lists the normal routes between control states; it does not
describe guards, data updates or central bug recovery.

## Rules for a new machine

1. **Name the control states and draw the graph first.** For each control state, list the states
   it may move to. Keep that table in code (`SUCCESSORS`), make each transition's type depend on
   its row, and snapshot the table in a test. The snapshot
   makes route changes visible; guards, data updates and waits need their own tests. List every
   edge an individual transition can choose, including recovery (e.g. `FAILED`). For the example
   above:

   ```ts
   const SUCCESSORS = {
     PING: ['PING', 'UP', 'GAVE_UP'],
     UP: [],
     GAVE_UP: [],
   } as const satisfies Record<State['controlState'], readonly State['controlState'][]>;
   ```
2. **Each control state carries only its own data.** When control states carry different data,
   make the state a union where each member has exactly the fields valid there, so an invalid
   combination does not type-check. That is the part of "what must be true here" (Floyd–Hoare) the
   type checker can hold; the rest goes in rule 6. Store facts and derive the rest: `failures`, not
   `attemptsLeft`.
3. **One action per step, and the action only reports.** An action performs I/O and returns what
   happened as a typed outcome, including expected failures (`retryable`, `not_found`, …). It does
   not decide what happens next and does not retry: a retry is a visible step, usually back to the
   same control state, so it shows up in tests, events and state dumps. A decision that uses only
   values the machine already holds (a precondition, a comparison) belongs in the transition, where
   it is an edge, not inside an action, where it is invisible. A resource shared by several
   machines (a long poll, a connection, a concurrency limit) is reached through an action too.
4. **`next` and `model` are pure.** Same state and response, same step. They depend only on the
   state, the response and fixed configuration: no mutable closure variables, caches, clock reads or
   `Math.random()`. Time arrives as `completedAt`, which is monotonic (`performance.now()`): use it
   for elapsed time and deadlines, never across processes or in storage. Wall-clock time is read in
   an action and returned in its response (see `clock_skew.ts`). Jitter arrives the same way, e.g. a
   `[0, 1)` sample in the outcome.
5. **Reports go in `event`; for time, ask who reads the value.**
   - Only the driver: return it as `wait`. A small wrapper around the model can attach it, a
     constant (`clock_skew.ts`) or computed from the *new* state (`nodes_version.ts`); when the
     interval depends on the new mode, test a mode change so you catch using the old one.
   - A later action or transition (a deadline such as `until` or `remindAt`): it is state.
   - A wait that must end early (a wake-up, a shutdown with work left; `wait` is cut short only by
     the abort signal): make waiting the action of its own control state, with its duration as that
     state's data.

   Avoid a log line, a `nextActionAt` or a `retryDelay` carried by every state, which each later
   transition must remember to clear.
6. **Write the invariant first and test it two ways.**
   - *Per step:* check Inv on `initialState` (I1). For hand-built states that satisfy Inv (or,
     later, generated ones) and sample responses of each outcome their action allows, including
     `{ ok: false }`, check Inv on `model(s, result).state` (I2). If the machine's bug policy is to
     throw (rule 8), test that throw on its own. Write these as a table, one row per
     (state, outcome) → expected step. No driver or clock is needed:

     ```ts
     const { state } = pingMachine(ping).model(
       { controlState: 'PING', failures: 2 },
       { ok: true, value: { type: 'unavailable' }, completedAt: 0 }
     );
     expect(state).toEqual({ controlState: 'GAVE_UP' }); // and Inv(state)
     ```
   - *On runs:* check Inv after every yielded step of simulations on `virtualClock()`.

   Neither proves I2; they find counterexamples. Keep checks on one state (Inv) separate from
   checks on a step, which relate s and t ("the edge is in `SUCCESSORS`", "positions never
   decrease") and are checked on pairs. Production code does not re-check them.

   For the example above: *in `PING`, `0 ≤ failures < 3`.* I1 holds because the machine starts
   with `failures: 0`. For I2, the only edge into `PING` is from `PING` itself, taken only when
   `failures + 1 < 3`; otherwise it goes to `GAVE_UP`. The test above checks that boundary. A union
   type cannot express the inequality.
7. **One action need not mean one request.** Grouping requests in an action doesn't stop other
   nodes from acting between them. If the machine must decide how to recover after the first
   request, return its outcome and let the transition decide (rule 3). A green health check can
   tell you to start bulk indexing; it doesn't mean the index is still green. Test the case where
   the first batch fails (rule 6).
8. **Decide what a bug does.** An uncaught throw in `next` or `model` ends `run`. An action that
   throws or rejects gives `model` an `{ ok: false }` response instead. With expected failures
   returned as outcomes (rule 3), treat that response as a bug: rethrow `result.error` unless the
   machine has an explicit recovery policy. If you recover centrally, report the bug and declare the
   recovery targets alongside `SUCCESSORS`, not in every row.

[paper]: https://www.microsoft.com/en-us/research/uploads/prod/2016/12/Computation-and-State-Machines.pdf

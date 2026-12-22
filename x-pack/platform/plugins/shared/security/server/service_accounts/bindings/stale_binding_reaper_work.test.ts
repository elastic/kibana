/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { REAPER_INTERRUPTED, StaleBindingReaperWork } from './stale_binding_reaper_work';

/** A call that settles only when the test says so. */
const deferredCall = () => {
  const settle = Promise.withResolvers<string>();
  const call = jest.fn((_callSignal?: AbortSignal) => settle.promise);
  return { settle, call };
};

/** A call that rejects with its own error once its signal aborts, as a client call does. */
const abortableCall = () =>
  jest.fn(
    (callSignal: AbortSignal) =>
      new Promise<string>((_resolve, reject) => {
        callSignal.addEventListener('abort', () => reject(new Error('Request aborted')), {
          once: true,
        });
      })
  );

const listenerCount = (signal: AbortSignal) => {
  let count = 0;
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  jest.spyOn(signal, 'addEventListener').mockImplementation((...args) => {
    count++;
    add(...args);
  });
  jest.spyOn(signal, 'removeEventListener').mockImplementation((...args) => {
    count--;
    remove(...args);
  });
  return () => count;
};

describe('StaleBindingReaperWork', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('makes a caller wait for a slot, and hands a freed slot to the next waiter', async () => {
    const work = new StaleBindingReaperWork(1);
    const signal = new AbortController().signal;
    const first = deferredCall();
    const second = deferredCall();
    const third = deferredCall();

    const running = work.run(signal, first.call);
    const waiting = work.run(signal, second.call);
    const lastInLine = work.run(signal, third.call);
    await jest.advanceTimersByTimeAsync(0);
    expect(work.waiting).toBe(2);
    expect(second.call).not.toHaveBeenCalled();

    first.settle.resolve('first');
    await expect(running).resolves.toBe('first');
    expect(second.call).toHaveBeenCalledTimes(1);
    expect(third.call).not.toHaveBeenCalled();

    second.settle.resolve('second');
    await expect(waiting).resolves.toBe('second');
    third.settle.resolve('third');
    await expect(lastInLine).resolves.toBe('third');
    expect(work.waiting).toBe(0);
  });

  it('keeps the slot of a timed-out call until the call settles', async () => {
    const work = new StaleBindingReaperWork(1);
    const signal = new AbortController().signal;
    const slow = deferredCall();
    const next = deferredCall();

    const timedOut = work.run(signal, slow.call, 100);
    const waiting = work.run(signal, next.call, 100);
    const timedOutResult = expect(timedOut).rejects.toThrow('timed out after 100ms');
    await jest.advanceTimersByTimeAsync(1000);
    await timedOutResult;
    expect(next.call).not.toHaveBeenCalled();

    // The time limit of the waiting call starts only now.
    slow.settle.reject(new Error('late failure'));
    await jest.advanceTimersByTimeAsync(50);
    expect(next.call.mock.calls[0][0]?.aborted).toBe(false);
    next.settle.resolve('next');
    await expect(waiting).resolves.toBe('next');
  });

  it.each(['the caller aborts', 'the work stops'] as const)(
    'rejects with REAPER_INTERRUPTED, not the error of the call, when %s',
    async (interruption) => {
      const work = new StaleBindingReaperWork(1);
      const controller = new AbortController();
      const call = abortableCall();
      const running = work.run(controller.signal, call);
      await jest.advanceTimersByTimeAsync(0);
      expect(call).toHaveBeenCalledTimes(1);

      if (interruption === 'the caller aborts') controller.abort();
      else void work.stop();
      await expect(running).rejects.toBe(REAPER_INTERRUPTED);
    }
  );

  it('rejects with a timeout, not the error of the call, when the call runs out of time', async () => {
    const work = new StaleBindingReaperWork(1);
    const running = work.run(new AbortController().signal, abortableCall(), 100);
    const timedOut = expect(running).rejects.toThrow('timed out after 100ms');
    await jest.advanceTimersByTimeAsync(100);
    await timedOut;
  });

  it('removes an aborted waiter without taking a slot or leaving a listener', async () => {
    const work = new StaleBindingReaperWork(1);
    const held = deferredCall();
    const running = work.run(new AbortController().signal, held.call);

    const controller = new AbortController();
    const listeners = listenerCount(controller.signal);
    const abandoned = deferredCall();
    const waiting = work.run(controller.signal, abandoned.call);
    await jest.advanceTimersByTimeAsync(0);
    expect(work.waiting).toBe(1);

    controller.abort();
    await expect(waiting).rejects.toBe(REAPER_INTERRUPTED);
    expect(work.waiting).toBe(0);
    expect(listeners()).toBe(0);

    held.settle.resolve('held');
    await running;
    const next = deferredCall();
    next.settle.resolve('next');
    await expect(work.run(new AbortController().signal, next.call)).resolves.toBe('next');
    expect(abandoned.call).not.toHaveBeenCalled();
  });

  it('does not start a call when the caller aborts as the slot is handed over', async () => {
    const work = new StaleBindingReaperWork(1);
    const held = deferredCall();
    const running = work.run(new AbortController().signal, held.call);

    const controller = new AbortController();
    const remove = controller.signal.removeEventListener.bind(controller.signal);
    // The handover removes the waiter's listener. Abort right then, before the waiter resumes.
    jest.spyOn(controller.signal, 'removeEventListener').mockImplementation((...args) => {
      remove(...args);
      controller.abort();
    });
    const late = deferredCall();
    const waiting = work.run(controller.signal, late.call);
    await jest.advanceTimersByTimeAsync(0);

    held.settle.resolve('held');
    await running;
    await expect(waiting).rejects.toBe(REAPER_INTERRUPTED);
    expect(late.call).not.toHaveBeenCalled();

    const next = deferredCall();
    next.settle.resolve('next');
    await expect(work.run(new AbortController().signal, next.call)).resolves.toBe('next');
  });

  it('does not start a call when the caller aborts before it resumes with a free slot', async () => {
    const work = new StaleBindingReaperWork(1);
    const controller = new AbortController();
    const early = deferredCall();

    const running = work.run(controller.signal, early.call);
    controller.abort();
    await expect(running).rejects.toBe(REAPER_INTERRUPTED);
    expect(early.call).not.toHaveBeenCalled();

    const next = deferredCall();
    next.settle.resolve('next');
    await expect(work.run(new AbortController().signal, next.call)).resolves.toBe('next');
  });

  it('does not send a delete when the work stops before the caller resumes', async () => {
    const work = new StaleBindingReaperWork(1);
    const deleteCall = jest.fn(async () => true);

    const deleting = work.sendDelete(new AbortController().signal, deleteCall);
    await expect(work.stop()).resolves.toBe(0);
    await expect(deleting).rejects.toBe(REAPER_INTERRUPTED);
    expect(deleteCall).not.toHaveBeenCalled();
  });

  it('refuses new work and rejects waiting callers once it stops', async () => {
    const work = new StaleBindingReaperWork(1);
    const signal = new AbortController().signal;
    const held = deferredCall();
    const running = work.run(signal, held.call);
    const deleteCall = jest.fn(async () => true);
    const waitingDelete = work.sendDelete(signal, deleteCall);
    await jest.advanceTimersByTimeAsync(0);

    await expect(work.stop()).resolves.toBe(0);
    await expect(waitingDelete).rejects.toBe(REAPER_INTERRUPTED);
    await expect(running).rejects.toBe(REAPER_INTERRUPTED);
    await expect(work.sendDelete(signal, deleteCall)).rejects.toBe(REAPER_INTERRUPTED);
    expect(deleteCall).not.toHaveBeenCalled();
  });

  it('waits for a sent delete when the caller aborts, and drains it on stop', async () => {
    const work = new StaleBindingReaperWork(1);
    const controller = new AbortController();
    const sent = Promise.withResolvers<boolean>();
    const deleting = work.sendDelete(controller.signal, () => sent.promise);
    await jest.advanceTimersByTimeAsync(0);

    controller.abort();
    const stopped = work.stop();
    await jest.advanceTimersByTimeAsync(1000);
    sent.resolve(true);
    await expect(deleting).resolves.toBe(true);
    await expect(stopped).resolves.toBe(0);
  });
});

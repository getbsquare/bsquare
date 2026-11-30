import { describe, it, expect, vi, afterEach } from 'vitest';

// R12: the ref table drops entries whose element has been garbage-collected.
// GC can't be forced in a test, so WeakRef is replaced by one whose target we can "collect".
class FakeWeakRef<T> {
  static all: FakeWeakRef<any>[] = [];
  collected = false;
  constructor(private target: T) {
    FakeWeakRef.all.push(this);
  }
  deref(): T | undefined {
    return this.collected ? undefined : this.target;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  document.body.innerHTML = '';
});

describe('R12: ref table housekeeping', () => {
  it('drops collected entries at the start of buildOutline and keeps live refs stable', async () => {
    vi.stubGlobal('WeakRef', FakeWeakRef);
    vi.resetModules();
    const outline = await import('./outline');
    document.body.innerHTML = '<button id="a">A</button><button id="b">B</button>';
    const first = outline.buildOutline().items.map((i) => i.ref);
    expect(outline.refTableSize()).toBe(2);

    document.getElementById('a')!.remove();
    FakeWeakRef.all[0].collected = true; // element "a" was garbage-collected
    const second = outline.buildOutline().items.map((i) => i.ref);
    expect(outline.refTableSize()).toBe(1);
    expect(second).toEqual([first[1]]);
    expect((outline.resolveTarget(first[1]) as any).element).toBe(document.getElementById('b'));
  });
});

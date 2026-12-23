import { renderMemory } from "../../managed-memory-context.ts";
import { effectScratchPixels } from "./effect-shared.ts";

/** What an effect sees: results it can hand to the next shutter samples. */
export type EffectShare<T> = {
  /** Values an earlier sample of this exposure added under this key. */
  get(key: string): readonly T[] | undefined;
  /** Reserve room for a new key. False when it does not fit: do not add. */
  open(key: string, bytes: number): boolean;
  /** Hand over one value. It is released when the exposure ends. */
  add(key: string, value: T): void;
};

/**
 * Results that every shutter sample of one frame can reuse, such as grain, whose
 * pattern is held for the exposure. The backend creates one per exposure and
 * disposes it with the frame, so nothing is kept between frames.
 */
export class ExposureShare<T extends object> implements EffectShare<T> {
  private readonly entries = new Map<string, T[]>();
  private readonly values = new Set<T>();
  private used = 0;
  constructor(
    private readonly limit: number,
    private readonly release: (value: T) => void,
  ) {}
  get(key: string) {
    return this.entries.get(key);
  }
  has(value: T) {
    return this.values.has(value);
  }
  open(key: string, bytes: number) {
    if (this.entries.has(key) || this.used + bytes > this.limit) return false;
    this.entries.set(key, []);
    this.used += bytes;
    return true;
  }
  add(key: string, value: T) {
    this.entries.get(key)!.push(value);
    this.values.add(value);
  }
  dispose() {
    let failed = false,
      first: unknown;
    for (const value of this.values)
      try {
        this.release(value);
      } catch (error) {
        if (!failed) first = error;
        failed = true;
      }
    this.values.clear();
    this.entries.clear();
    this.used = 0;
    if (failed) throw first;
  }
}

/** One effect's scratch budget, and at most an eighth of the free managed memory. */
function exposureShareBytes(target: { width: number; height: number }) {
  const bytes = effectScratchPixels(target) * 4,
    memory = renderMemory();
  return memory
    ? Math.min(
        bytes,
        (memory.limits.pixels - memory.statistics.current.pixels) / 8,
      )
    : bytes;
}

type ShareOwner<T extends object> = { share?: ExposureShare<T> | undefined };

/** Start sharing for the exposure drawn into `target`; pair with `close`. */
export function openExposureShare<T extends object>(
  owner: ShareOwner<T>,
  target: { width: number; height: number },
  release: (value: T) => void,
) {
  owner.share = new ExposureShare(exposureShareBytes(target), release);
}

export function closeExposureShare<T extends object>(owner: ShareOwner<T>) {
  const { share } = owner;
  owner.share = undefined;
  share?.dispose();
}

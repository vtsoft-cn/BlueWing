import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

/** One session-local, conditional undo. Never remember credentials, node
 * selection, ports, or a company login. A concurrent edit invalidates it. */
export class PolicyHistory<T> {
  private last?: {id:string; before:T; after:T};

  remember(before:T, after:T) {
    if (isDeepStrictEqual(before,after)) return;
    this.last = {id:randomUUID(), before:structuredClone(before), after:structuredClone(after)};
  }

  read(current:T) {
    if (!this.last || !isDeepStrictEqual(this.last.after,current)) return;
    return {id:this.last.id,before:structuredClone(this.last.before)};
  }

  clear() { this.last=undefined; }
}

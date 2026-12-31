/**
 * Deciding when an operator is finished, without making anyone pause.
 *
 * An operator can take more than one stroke: a plus is a line and a bar, a
 * times is two diagonals, a divide is a line and two marks. The strokes of one
 * operator arrive close together, and the digit after it arrives just as close,
 * so waiting for a gap cannot separate them. Position does.
 *
 * The rule here is: keep a stroke if it could still be part of the operator
 * being drawn (see canExtendOperator), finish the operator the moment a stroke
 * cannot be, and hand that stroke straight on as the next digit. No timer sits
 * between the writer and the result. The only thing the timer does is finish an
 * operator that nothing follows, such as a minus at the end of a sum.
 */
import { canExtendOperator, canStartOperator, classifyOperator, describeStroke, type OperatorGuess } from './operators';
import type { Point } from './recognizer';

/**
 * How long to wait for the next stroke of the same operator before reading what
 * is there. Only matters when nothing follows: a stroke that arrives sooner is
 * judged on its shape, not on this clock.
 */
export const OPERATOR_CONTINUE_MS = 800;

/** a reading at least this confident is a finished operator, not a half-drawn one */
const CLEAR = 0.7;

export type FeedResult = {
  /** the operator to add to the expression now, if the strokes read as one */
  operator: OperatorGuess | null;
  /** a buffered stroke that turned out not to be part of an operator */
  orphan: Point[] | null;
  /** true when this stroke was taken by the operator rather than being a digit */
  consumed: boolean;
  /** strokes still held, waiting to see whether they grow into an operator */
  pending: number;
};

const nothing = (): FeedResult => ({ operator: null, orphan: null, consumed: false, pending: 0 });

export class OperatorBuffer {
  private strokes: Point[][] = [];

  get pending(): number {
    return this.strokes.length;
  }

  /** The strokes being held, for a reader that wants to know what ink it has. */
  held(): Point[][] {
    return this.strokes.slice();
  }

  clear(): void {
    this.strokes = [];
  }

  /** Offer the next stroke drawn where an operator is expected. */
  feed(points: Point[]): FeedResult {
    if (this.strokes.length === 0) {
      if (!canStartOperator(points)) return nothing();
      this.strokes = [points];
      return this.settle(true);
    }
    if (!canExtendOperator(this.strokes, points)) {
      const finished = this.finish();
      return { operator: finished.operator, orphan: finished.orphan, consumed: false, pending: 0 };
    }
    this.strokes = [...this.strokes, points];
    return this.settle(true);
  }

  /** Nothing more arrived: read whatever is held. */
  flush(): FeedResult {
    const finished = this.finish();
    return { operator: finished.operator, orphan: finished.orphan, consumed: false, pending: 0 };
  }

  private settle(consumed: boolean): FeedResult {
    const guess = classifyOperator(this.strokes);
    // commit the moment the shape is complete: a plus or a divide drawn in one
    // motion is finished as soon as it is read, while a lone horizontal or a
    // lone diagonal stays held because it can still grow into another operator
    if (guess && guess.settled && guess.confidence >= CLEAR) {
      this.strokes = [];
      return { operator: guess, orphan: null, consumed, pending: 0 };
    }
    return { operator: null, orphan: null, consumed, pending: this.strokes.length };
  }

  private finish(): { operator: OperatorGuess | null; orphan: Point[] | null } {
    const strokes = this.strokes;
    this.strokes = [];
    if (strokes.length === 0) return { operator: null, orphan: null };
    const guess = classifyOperator(strokes);
    if (guess) return { operator: guess, orphan: null };
    // nothing readable: a single real stroke is more likely a digit written in
    // the operator's place than noise, so let the digit reader have it
    const infos = strokes.map(describeStroke);
    const longest = Math.max(...infos.map((s) => s.length));
    const real = strokes.filter((_, i) => infos[i].chord >= longest * 0.34);
    return { operator: null, orphan: real.length === 1 ? real[0] : null };
  }
}

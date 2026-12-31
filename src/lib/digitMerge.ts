/**
 * Deciding whether a stroke is the rest of the digit just written, or the
 * start of the next one.
 *
 * People lift the pen in the middle of a digit: a 4 is a bar and a stem, a 5 is
 * a bar and a belly, a 7 is a bar and a leg. In the air that lift looks exactly
 * like the lift between two digits, and the clock cannot tell them apart,
 * because writing the next digit takes about as long as finishing this one.
 * Position can: the parts of one digit are written in the same column, so the
 * new stroke lands on top of the ink already there. Two digits sit side by side,
 * so the new stroke starts to the right of the ink already there.
 *
 * The model is the second opinion, never the first: a merged 5 and 7 look like a
 * 0 to it (measured), so a confident reading of the merged ink proves nothing.
 * It is used the other way round, to veto a merge when both strokes already read
 * as whole digits on their own.
 */
import { boxOf, recognize, recognizeStrokes, type Box, type Point, type Recognition } from './recognizer';

/**
 * How long a written digit stays open for another stroke. Longer than any
 * sensible pause inside one digit, short enough that a stroke drawn much later
 * starts something new.
 */
export const DIGIT_CONTINUE_MS = 2500;

/** how far above or below the ink a stroke may sit and still belong to it */
const VERTICAL_REACH = 0.6;
/**
 * How much of the narrower stroke has to lie over the other one before the two
 * are one digit. Measured: the parts of a 4, 5 or 7 always cross the ink already
 * there, at 0.35 or more of the narrower stroke, while two digits written as
 * close as they can be touch at 0 and never overlap.
 */
const OVERLAP_SHARE = 0.2;
/** below this the join is a judgement call, so the reading is offered for correction */
const CLEAR_OVERLAP = 0.5;

export type MergeEvidence = {
  /** px the new stroke reaches into the old ink's column; negative means a gap */
  overlapX: number;
  /** the share of the narrower stroke that lies over the other one, 0..1 */
  overlapShare: number;
  /** px between the two, when they do not touch */
  gapX: number;
  /** px above or below the old ink, 0 when the strokes are level */
  gapY: number;
  size: number;
};

export type MergeDecision = {
  merge: boolean;
  /** the reading of the joined ink, when it is joined */
  reading?: Recognition;
  /** true when the join is a guess the writer should be asked about */
  flag: boolean;
  /** what the decision was made on, for the tests and the harness */
  evidence: MergeEvidence;
  why: 'overlap' | 'separate' | 'far-apart' | 'no-reading';
};

function evidenceFor(glyph: Point[][], next: Point[]): MergeEvidence {
  const gb: Box = boxOf(glyph);
  const nb: Box = boxOf([next]);
  const size = Math.max(gb.w, gb.h, nb.w, nb.h, 1);
  const overlapX = Math.min(gb.maxX, nb.maxX) - Math.max(gb.minX, nb.minX);
  const gapX = nb.minX - gb.maxX;
  const gapY = Math.max(nb.minY - gb.maxY, gb.minY - nb.maxY, 0);
  // the narrower of the two decides: a stem drawn through a wide bar is all
  // overlap for the stem, and a neighbour that only grazes the last digit is a
  // small share of either one
  const narrow = Math.min(gb.w, nb.w);
  const overlapShare = narrow > 0 ? Math.max(0, overlapX) / narrow : 0;
  return { overlapX, overlapShare, gapX, gapY, size };
}

/**
 * Should `next` join the digit already drawn in `glyph`?
 *
 * `glyph` is every stroke of the digit so far, oldest first. The decision does
 * not look at how long the writer took: see the note at the top.
 */
export function decideDigitContinuation(glyph: Point[][], next: Point[]): MergeDecision {
  const evidence = evidenceFor(glyph, next);
  const { overlapShare, gapY, size } = evidence;
  const separate: MergeDecision = { merge: false, flag: false, evidence, why: 'separate' };

  if (glyph.length === 0 || next.length === 0) return { ...separate, why: 'no-reading' };
  if (gapY > VERTICAL_REACH * size) return { ...separate, why: 'far-apart' };
  if (overlapShare < OVERLAP_SHARE) return separate;

  const merged = recognizeStrokes([...glyph, next]);
  // a join this clean needs no comment; a marginal one is offered for correction
  const flag = merged.uncertain || overlapShare < CLEAR_OVERLAP;
  return { merge: true, reading: merged, flag, evidence, why: 'overlap' };
}

/** The digit read from a whole glyph, which is what the app commits. */
export function readGlyph(glyph: Point[][]): Recognition {
  return glyph.length === 1 ? recognize(glyph[0]) : recognizeStrokes(glyph);
}

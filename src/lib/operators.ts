/**
 * Operator recognition by geometry, not by a trained model.
 *
 * After a digit the app expects an operator, so only four shapes are possible
 * and they are geometrically distinct:
 *   −   one near-horizontal stroke
 *   +   a horizontal and a vertical that cross
 *   ×   two diagonals that cross
 *   ÷   a horizontal with a short mark above and below
 * Stroke count, stroke angle and whether strokes intersect decide it.
 */
import type { Point } from './recognizer';
import type { OperatorSymbol } from './expr';

export type OperatorCandidate = { op: OperatorSymbol; confidence: number };
export type OperatorGuess = {
  op: OperatorSymbol;
  confidence: number;
  alternatives: OperatorCandidate[];
  uncertain: boolean;
};

export type StrokeInfo = {
  points: Point[];
  length: number;
  chord: number;
  straightness: number;
  /** degrees, 0 = horizontal, 90 = vertical, range (-90, 90] */
  angle: number;
  center: Point;
  start: Point;
  end: Point;
};

const rad2deg = (r: number) => (r * 180) / Math.PI;

export function describeStroke(points: Point[]): StrokeInfo {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) {
    length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  const start = points[0];
  const end = points[points.length - 1];
  const chord = Math.hypot(end.x - start.x, end.y - start.y);
  let angle = rad2deg(Math.atan2(end.y - start.y, end.x - start.x));
  if (angle > 90) angle -= 180;
  if (angle <= -90) angle += 180;
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  return {
    points,
    length,
    chord,
    straightness: length === 0 ? 0 : Math.min(1, chord / length),
    angle,
    center: { x: sx / points.length, y: sy / points.length },
    start,
    end,
  };
}

function cross(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

export function segmentsIntersect(a1: Point, a2: Point, b1: Point, b2: Point): boolean {
  const d1 = cross(b1, b2, a1);
  const d2 = cross(b1, b2, a2);
  const d3 = cross(a1, a2, b1);
  const d4 = cross(a1, a2, b2);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Split a stroke that bends sharply into its two halves (a "+" drawn without lifting). */
export function splitBent(info: StrokeInfo): [StrokeInfo, StrokeInfo] | null {
  const { points, start, end } = info;
  if (points.length < 6) return null;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy) || 1;
  let bestIdx = -1;
  let bestDist = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const d = Math.abs(dy * (points[i].x - start.x) - dx * (points[i].y - start.y)) / len;
    if (d > bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  if (bestIdx < 0 || bestDist < info.chord * 0.12) return null;
  const first = points.slice(0, bestIdx + 1);
  const second = points.slice(bestIdx);
  if (first.length < 2 || second.length < 2) return null;
  return [describeStroke(first), describeStroke(second)];
}

const isHorizontal = (s: StrokeInfo) => Math.abs(s.angle) <= 25 && s.straightness > 0.8;
const isVertical = (s: StrokeInfo) => Math.abs(s.angle) >= 58 && s.straightness > 0.8;
const isDiagonalUp = (s: StrokeInfo) => s.angle >= 22 && s.angle <= 68 && s.straightness > 0.78; // down-right
const isDiagonalDown = (s: StrokeInfo) => s.angle <= -22 && s.angle >= -68 && s.straightness > 0.78; // up-right
const isDiagonal = (s: StrokeInfo) => isDiagonalUp(s) || isDiagonalDown(s);

/**
 * Where along `a` the line through `b` crosses it: 0 at a.start, 1 at a.end.
 * Null when the two are parallel, or when they miss each other by more than a
 * little slop, so a hand-drawn crossing that overshoots still counts.
 */
export function crossingOn(a: StrokeInfo, b: StrokeInfo): number | null {
  const rx = a.end.x - a.start.x;
  const ry = a.end.y - a.start.y;
  const sx = b.end.x - b.start.x;
  const sy = b.end.y - b.start.y;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-6) return null;
  const t = ((b.start.x - a.start.x) * sy - (b.start.y - a.start.y) * sx) / denom;
  const u = ((b.start.x - a.start.x) * ry - (b.start.y - a.start.y) * rx) / denom;
  if (t < -0.15 || t > 1.15 || u < -0.15 || u > 1.15) return null;
  return Math.max(0, Math.min(1, t));
}

/** how far a stroke reaches above and below a horizontal line at `y` */
function reachAcross(s: StrokeInfo, y: number): { above: number; below: number } {
  return { above: y - Math.min(s.start.y, s.end.y), below: Math.max(s.start.y, s.end.y) - y };
}

/**
 * Does `cross` make a plus out of the horizontal `bar`?
 *
 * This is the one place a minus and a plus can be confused, and the difference
 * is where the second stroke sits. On a plus the crossbar goes through the
 * middle of the horizontal and sticks out both above and below it. A digit
 * written after a minus is a new glyph: it starts at or past the end of the
 * horizontal, so it crosses near an end or not at all.
 */
function crossbarFit(bar: StrokeInfo, cross: StrokeInfo): number | null {
  if (!isHorizontal(bar)) return null;
  if (!isVertical(cross)) return null;
  if (cross.chord < bar.chord * 0.4) return null; // a tick, not a crossbar
  const t = crossingOn(bar, cross);
  if (t === null || t < 0.15 || t > 0.85) return null;
  const { above, below } = reachAcross(cross, bar.center.y);
  if (above < bar.chord * 0.1 || below < bar.chord * 0.1) return null;
  // an off-centre crossbar is still a plus, but a doubtful one
  const balance = Math.min(above, below) / Math.max(above, below, 1e-6);
  return balance >= 0.4 ? 0.95 : 0.6 + 0.35 * (balance / 0.4);
}

/** a short mark sitting above or below the middle of the horizontal, as in ÷ */
function markSitsOn(bar: StrokeInfo, mark: StrokeInfo): boolean {
  const left = Math.min(bar.start.x, bar.end.x) - bar.chord * 0.1;
  const right = Math.max(bar.start.x, bar.end.x) + bar.chord * 0.1;
  const mx = (mark.start.x + mark.end.x) / 2;
  const dy = Math.abs(mark.center.y - bar.center.y);
  return mx >= left && mx <= right && dy > bar.chord * 0.1 && dy < bar.chord * 0.95;
}

/**
 * Can this stroke be part of the operator that is being drawn, or is it the
 * next digit? Answering that from the geometry is what lets someone write
 * without pausing: the moment a stroke cannot belong to the operator, the
 * operator is finished and the stroke is read as a digit.
 */
export function canExtendOperator(buffered: Point[][], next: Point[]): boolean {
  if (buffered.length === 0 || buffered.length >= 3) return false;
  const infos = buffered.map(describeStroke).filter((s) => s.length > 1);
  const mark = describeStroke(next);
  if (infos.length === 0 || mark.length < 1) return false;
  const longest = Math.max(...infos.map((s) => s.length), mark.length);
  const isMark = (s: StrokeInfo) => s.chord < longest * 0.34;

  if (infos.length === 1) {
    const b = infos[0];
    if (isMark(b)) return isHorizontal(mark) || isMark(mark);
    if (isHorizontal(b)) {
      if (isMark(mark)) return markSitsOn(b, mark);
      return crossbarFit(b, mark) !== null;
    }
    if (isVertical(b)) return crossbarFit(mark, b) !== null;
    if (isDiagonal(b)) return isDiagonal(mark);
    return false;
  }

  // two strokes: either a bar with one mark, or two marks waiting for the bar
  const marks = infos.filter(isMark);
  const bars = infos.filter((s) => !isMark(s) && isHorizontal(s));
  if (marks.length === 2) return isHorizontal(mark) && !isMark(mark);
  if (bars.length === 1 && marks.length === 1) {
    if (!isMark(mark) || !markSitsOn(bars[0], mark)) return false;
    const side = (m: StrokeInfo) => Math.sign(m.center.y - bars[0].center.y);
    return side(mark) !== 0 && side(mark) !== side(marks[0]);
  }
  return false;
}

/**
 * May this stroke begin an operator? A straight stroke can: it is a minus, a
 * crossbar, a diagonal or a mark. A curved one is a digit, so it is read as one
 * straight away rather than held back.
 */
export function canStartOperator(points: Point[]): boolean {
  const info = describeStroke(points);
  return info.length > 1 && info.straightness > 0.78;
}

/**
 * A rule score is already a confidence: 0.95 means the shape matched a rule
 * cleanly, 0.35 means it only half matched. All four operators come back so the
 * UI can always offer a correction.
 */
function rank(scores: Record<OperatorSymbol, number>): OperatorCandidate[] {
  return (Object.entries(scores) as [OperatorSymbol, number][])
    .sort((a, b) => b[1] - a[1])
    .map(([op, v]) => ({ op, confidence: Math.max(0, Math.min(1, v)) }));
}

/**
 * Classify one or more strokes drawn for a single operator.
 * `strokes` are the strokes in the order they were drawn.
 */
export function classifyOperator(strokes: Point[][]): OperatorGuess | null {
  const infos = strokes.map(describeStroke).filter((s) => s.length > 1);
  if (infos.length === 0) return null;
  const longest = Math.max(...infos.map((s) => s.length));

  // short marks count as dots (the two marks of a ÷)
  const dots = infos.filter((s) => s.length < longest * 0.34 || s.chord < longest * 0.3);
  let main = infos.filter((s) => !dots.includes(s));

  // a "+" drawn in one stroke: split it at its bend
  const extra: StrokeInfo[] = [];
  if (main.length === 1) {
    const split = splitBent(main[0]);
    if (split && split[0].length > longest * 0.3 && split[1].length > longest * 0.3) {
      const [a, b] = split;
      const perp = Math.abs(Math.abs(a.angle) - Math.abs(b.angle));
      const oneH = isHorizontal(a) || isHorizontal(b);
      const oneV = isVertical(a) || isVertical(b);
      if (oneH && oneV && perp > 40) {
        main = [a, b];
        extra.push(a, b);
      }
    }
  }

  const scores: Record<OperatorSymbol, number> = { '+': 0, '−': 0, '×': 0, '÷': 0 };
  const h = main.filter(isHorizontal);
  const v = main.filter(isVertical);
  const up = main.filter(isDiagonalUp);
  const down = main.filter(isDiagonalDown);

  // minus: a single horizontal stroke, and nothing else on the page
  if (main.length === 1 && isHorizontal(main[0]) && dots.length === 0) {
    scores['−'] = 0.9 + 0.1 * main[0].straightness;
  }

  // plus: a crossbar through the middle of the horizontal, sticking out both sides
  for (const a of h) {
    for (const b of v) {
      const fit = crossbarFit(a, b);
      if (fit !== null) scores['+'] = Math.max(scores['+'], fit);
    }
  }

  // times: two diagonals that cross
  for (const a of up) {
    for (const b of down) {
      if (segmentsIntersect(a.start, a.end, b.start, b.end)) scores['×'] = Math.max(scores['×'], 0.95);
      else if (Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y) < longest * 0.35) {
        scores['×'] = Math.max(scores['×'], 0.6);
      }
    }
  }
  // a single diagonal stroke is more likely a sloppy × than anything else
  if (main.length === 1 && (isDiagonalUp(main[0]) || isDiagonalDown(main[0]))) scores['×'] = Math.max(scores['×'], 0.35);

  // divide: a horizontal with a mark above and a mark below
  if (h.length === 1) {
    const line = h[0];
    const above = dots.filter((d) => d.center.y < line.center.y - longest * 0.1);
    const below = dots.filter((d) => d.center.y > line.center.y + longest * 0.1);
    if (above.length >= 1 && below.length >= 1) {
      scores['÷'] = 0.95;
    } else if (dots.length >= 1) {
      // a horizontal with only one mark could be a half-drawn divide
      scores['÷'] = Math.max(scores['÷'], 0.55);
      scores['−'] = Math.max(scores['−'], 0.4);
    }
  }

  const ranked = rank(scores);
  const top = ranked[0];
  if (top.confidence === 0) return null;
  return {
    op: top.op,
    confidence: top.confidence,
    alternatives: ranked,
    uncertain: top.confidence < 0.7,
  };
}

export const OPERATOR_LABEL: Record<OperatorSymbol, string> = { '+': '+', '−': '−', '×': '×', '÷': '÷' };

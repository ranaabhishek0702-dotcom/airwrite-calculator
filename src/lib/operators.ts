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
const isVertical = (s: StrokeInfo) => Math.abs(s.angle) >= 65 && s.straightness > 0.8;
const isDiagonalUp = (s: StrokeInfo) => s.angle >= 22 && s.angle <= 68 && s.straightness > 0.78; // down-right
const isDiagonalDown = (s: StrokeInfo) => s.angle <= -22 && s.angle >= -68 && s.straightness > 0.78; // up-right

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

  // plus: a horizontal and a vertical that cross
  for (const a of h) {
    for (const b of v) {
      if (segmentsIntersect(a.start, a.end, b.start, b.end)) {
        scores['+'] = Math.max(scores['+'], 0.95);
      } else if (Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y) < longest * 0.35) {
        scores['+'] = Math.max(scores['+'], 0.6); // close but not crossing
      }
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

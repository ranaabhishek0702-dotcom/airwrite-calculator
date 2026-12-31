/**
 * Operator recognition by geometry, not by a trained model.
 *
 * After a digit the app expects an operator, so only four shapes are possible
 * and they are geometrically distinct:
 *   −   one near-horizontal stroke
 *   +   a horizontal and a vertical that cross
 *   ×   two diagonals that cross
 *   ÷   a horizontal with a short mark above and below
 *
 * How many strokes the shape arrived in is not what decides it. A finger in the
 * air draws a "+" in one motion (along the bar, back to the middle, then down
 * through it), a "÷" in one motion (the bar, then up and down for the two
 * marks), and a "×" as a single diagonal. So a single stroke is first taken
 * apart into the straight parts it actually drew (see decomposeStroke), and the
 * parts are then matched against the same four shapes. The two-stroke forms
 * keep working because their strokes simply decompose into themselves.
 */
import type { Point } from './recognizer';
import type { OperatorSymbol } from './expr';

export type OperatorCandidate = { op: OperatorSymbol; confidence: number };
export type OperatorGuess = {
  op: OperatorSymbol;
  confidence: number;
  alternatives: OperatorCandidate[];
  uncertain: boolean;
  /**
   * True when the shape cannot grow into a bigger operator, so the buffer may
   * commit it the moment it is read. A lone horizontal is not settled (it may
   * still become a "+" or a "÷"), and neither is a single diagonal (a second
   * one may still make it a "×").
   */
  settled: boolean;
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

/* ------------------------------------------------------------------ *
 * One continuous motion: taking a single stroke apart into its parts
 * ------------------------------------------------------------------ */

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
}

/** Ramer–Douglas–Peucker: the indices of the points that carry the stroke's shape. */
function rdpIndices(points: Point[], eps: number): number[] {
  if (points.length <= 2) return points.map((_, i) => i);
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop() as [number, number];
    let idx = -1;
    let best = eps;
    for (let i = a + 1; i < b; i += 1) {
      const d = distToSegment(points[i], points[a], points[b]);
      if (d > best) {
        best = d;
        idx = i;
      }
    }
    if (idx >= 0) {
      keep[idx] = true;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < points.length; i += 1) if (keep[i]) out.push(i);
  return out;
}

type Run = { from: number; to: number };

function runLength(points: Point[], run: Run): number {
  let len = 0;
  for (let i = run.from + 1; i <= run.to; i += 1) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return len;
}

function runAngle(points: Point[], run: Run): number {
  return Math.atan2(points[run.to].y - points[run.from].y, points[run.to].x - points[run.from].x);
}

function angleGap(a: number, b: number): number {
  let d = Math.abs(a - b) % (Math.PI * 2);
  if (d > Math.PI) d = Math.PI * 2 - d;
  return d;
}

/** Join neighbouring runs that head the same way, so a slightly wobbly line stays one part. */
function mergeRuns(points: Point[], runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const run of runs) {
    const prev = out[out.length - 1];
    if (prev && angleGap(runAngle(points, prev), runAngle(points, run)) <= (20 * Math.PI) / 180) {
      out[out.length - 1] = { from: prev.from, to: run.to };
    } else {
      out.push({ ...run });
    }
  }
  return out;
}

/** How much of the shorter run's span the longer one covers, when both are projected on it. */
function overlapRatio(points: Point[], a: Run, b: Run): number {
  const [shorter, longer] = runLength(points, a) <= runLength(points, b) ? [a, b] : [b, a];
  const dx = points[longer.to].x - points[longer.from].x;
  const dy = points[longer.to].y - points[longer.from].y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const project = (run: Run) => {
    const p1 = (points[run.from].x - points[longer.from].x) * ux + (points[run.from].y - points[longer.from].y) * uy;
    const p2 = (points[run.to].x - points[longer.from].x) * ux + (points[run.to].y - points[longer.from].y) * uy;
    return [Math.min(p1, p2), Math.max(p1, p2)] as [number, number];
  };
  const [s0, s1] = project(shorter);
  const [l0, l1] = project(longer);
  const overlap = Math.min(s1, l1) - Math.max(s0, l0);
  return Math.max(0, overlap) / (s1 - s0 || 1);
}

/**
 * A finger that draws a "+" without lifting goes along the bar and then comes
 * back over it to the middle before turning. That return trip is the same ink
 * twice, so it is dropped and the stroke keeps the part that covers it.
 */
function collapseRetraces(points: Point[], runs: Run[]): Run[] {
  let current = runs;
  let changed = true;
  while (changed && current.length > 1) {
    changed = false;
    for (let i = 0; i + 1 < current.length; i += 1) {
      const a = current[i];
      const b = current[i + 1];
      if (angleGap(runAngle(points, a), runAngle(points, b)) < Math.PI - 0.35) continue;
      if (overlapRatio(points, a, b) < 0.5) continue;
      const drop = runLength(points, a) <= runLength(points, b) ? a : b;
      current = current.filter((r) => r !== drop);
      changed = true;
      break;
    }
  }
  return current;
}

/**
 * Take one stroke apart into the straight parts it drew, in drawing order.
 * Returns null when the stroke is a single part (a plain line, or a curve),
 * which is the caller's cue to treat the stroke itself as one part.
 */
/** a light moving average, so hand tremor does not turn one straight part into several */
function smoothPath(points: Point[], radius = 1): Point[] {
  if (points.length < 3) return points;
  const out: Point[] = [];
  for (let i = 0; i < points.length; i += 1) {
    let sx = 0;
    let sy = 0;
    let n = 0;
    const from = Math.max(0, i - radius);
    const to = Math.min(points.length - 1, i + radius);
    for (let k = from; k <= to; k += 1) {
      sx += points[k].x;
      sy += points[k].y;
      n += 1;
    }
    out.push({ x: sx / n, y: sy / n });
  }
  return out;
}

export function decomposeStroke(info: StrokeInfo): StrokeInfo[] | null {
  const points = smoothPath(info.points);
  if (points.length < 5 || info.length < 12) return null;
  const eps = Math.max(1.2, info.chord * 0.025);
  const keep = rdpIndices(points, eps);
  if (keep.length < 3) return null;

  let runs: Run[] = [];
  for (let i = 1; i < keep.length; i += 1) runs.push({ from: keep[i - 1], to: keep[i] });

  // a run too short to be a part of its own belongs to the run before it
  const minRun = Math.max(4, info.chord * 0.05);
  const folded: Run[] = [];
  for (const run of runs) {
    if (folded.length > 0 && runLength(points, run) < minRun) {
      folded[folded.length - 1] = { from: folded[folded.length - 1].from, to: run.to };
    } else {
      folded.push({ ...run });
    }
  }

  runs = mergeRuns(points, folded);
  runs = collapseRetraces(points, runs);
  runs = mergeRuns(points, runs);
  if (runs.length < 2) return null;

  // every part is kept, bent ones included: the shape rules below only accept
  // straight parts, and a long bent part left over is what marks a digit
  const parts = runs.map((r) => describeStroke(points.slice(r.from, r.to + 1))).filter((p) => p.length > 1);
  if (parts.length < 2) return null;
  return parts;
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
 * crossbar, a diagonal or a mark. So can one continuous motion that already
 * draws a whole operator, such as a "+" or a "÷" without lifting. A curved one
 * is a digit, so it is read as one straight away rather than held back.
 */
export function canStartOperator(points: Point[]): boolean {
  const info = describeStroke(points);
  if (info.length <= 1) return false;
  if (info.straightness > 0.78) return true;
  const guess = classifyOperator([points]);
  return !!guess && guess.confidence >= 0.85;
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

/** do two horizontal parts lie on the same line? */
function sameLine(a: StrokeInfo, b: StrokeInfo): boolean {
  const tol = Math.max(6, Math.min(a.chord, b.chord) * 0.35);
  return Math.abs(a.center.y - b.center.y) <= tol;
}

/**
 * Classify one or more strokes drawn for a single operator.
 * `strokes` are the strokes in the order they were drawn; a stroke that drew
 * several parts in one motion is taken apart first, so the same rules cover the
 * one-stroke and the two-stroke way of writing the same operator.
 */
export function classifyOperator(strokes: Point[][]): OperatorGuess | null {
  const raw = strokes.map(describeStroke).filter((s) => s.length > 1);
  if (raw.length === 0) return null;

  const units: StrokeInfo[] = [];
  let decomposed = false;
  for (const stroke of raw) {
    const parts = decomposeStroke(stroke);
    if (parts) {
      decomposed = true;
      units.push(...parts);
    } else {
      units.push(stroke);
    }
  }

  const longest = Math.max(...units.map((s) => s.length));
  const isMark = (s: StrokeInfo) => s.chord < longest * 0.34 || s.length < longest * 0.3;
  // the marks of a divide are short and level, or a quick jab that leaves a blob;
  // a chopped-off piece of a longer line is neither, so it cannot stand in for one
  const isDot = (s: StrokeInfo) => isHorizontal(s) || s.length < longest * 0.15;
  const marks = units.filter(isMark);
  // when one motion drew everything, a mark has to be a level tick or a small
  // blob: a chopped-off piece of the crossbar is neither, and cannot pass for one
  const isLevelMark = (s: StrokeInfo) => isHorizontal(s) || s.length < longest * 0.06;
  const dots = marks.filter(decomposed && raw.length === 1 ? isLevelMark : isDot);
  const main = units.filter((s) => !isMark(s));

  const h = main.filter(isHorizontal);
  const v = main.filter(isVertical);
  const up = main.filter(isDiagonalUp);
  const down = main.filter(isDiagonalDown);

  const scores: Record<OperatorSymbol, number> = { '+': 0, '−': 0, '×': 0, '÷': 0 };
  const usedBy: Record<OperatorSymbol, StrokeInfo[]> = { '+': [], '−': [], '×': [], '÷': [] };

  // minus: horizontal ink and nothing else
  if (marks.length === 0 && h.length >= 1 && h.length === main.length && h.every((s) => sameLine(h[0], s))) {
    scores['−'] = 0.9 + 0.1 * Math.min(...h.map((s) => s.straightness));
    usedBy['−'] = h;
  }

  // divide: a bar with a mark above and a mark below. Written in one motion the
  // marks sit at the two ends of a crossbar that runs through the bar, so those
  // count too: the shape is the same, only the pen never left the page.
  const bar = h.slice().sort((a, b) => b.chord - a.chord)[0] ?? null;
  if (bar) {
    const left = Math.min(bar.start.x, bar.end.x) - bar.chord * 0.3;
    const right = Math.max(bar.start.x, bar.end.x) + bar.chord * 0.3;
    const nearX = (m: StrokeInfo) => m.center.x >= left && m.center.x <= right;
    const above = dots.filter((m) => nearX(m) && m.center.y < bar.center.y - longest * 0.1);
    const below = dots.filter((m) => nearX(m) && m.center.y > bar.center.y + longest * 0.1);

    let endTop: StrokeInfo | null = null;
    let endBottom: StrokeInfo | null = null;
    for (const c of v) {
      if (crossbarFit(bar, c) === null) continue;
      const top = c.start.y <= c.end.y ? c.start : c.end;
      const bottom = c.start.y <= c.end.y ? c.end : c.start;
      const tol = bar.chord * 0.3;
      endTop = endTop ?? dots.find((m) => Math.hypot(m.center.x - top.x, m.center.y - top.y) < tol) ?? null;
      endBottom = endBottom ?? dots.find((m) => Math.hypot(m.center.x - bottom.x, m.center.y - bottom.y) < tol) ?? null;
    }

    const hasAbove = above.length > 0 || endTop !== null;
    const hasBelow = below.length > 0 || endBottom !== null;
    const divMarks = [...above, ...below, ...(endTop ? [endTop] : []), ...(endBottom ? [endBottom] : [])];
    if (hasAbove && hasBelow) {
      scores['÷'] = 0.97;
      usedBy['÷'] = [bar, ...divMarks];
    } else if (hasAbove || hasBelow) {
      // a horizontal with only one mark could be a half-drawn divide
      scores['÷'] = 0.6;
      scores['−'] = Math.max(scores['−'], 0.4);
      usedBy['÷'] = [bar, ...divMarks];
    }
  }

  // plus: a crossbar through the middle of the horizontal, sticking out both
  // sides. When the bar already reads as a divide, the crossbar is the stem
  // that joins its two marks, so the plus reading is only a fallback.
  for (const a of h) {
    for (const b of v) {
      const fit = crossbarFit(a, b);
      if (fit === null) continue;
      const score = scores['÷'] >= 0.9 ? Math.min(fit, 0.5) : fit;
      if (score > scores['+']) {
        scores['+'] = score;
        usedBy['+'] = [a, b];
      }
    }
  }

  // times: two diagonals that cross, or the one diagonal people write in a single stroke
  for (const a of up) {
    for (const b of down) {
      if (segmentsIntersect(a.start, a.end, b.start, b.end)) {
        if (scores['×'] < 0.95) usedBy['×'] = [a, b];
        scores['×'] = Math.max(scores['×'], 0.95);
      } else if (Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y) < longest * 0.35) {
        if (scores['×'] < 0.6) usedBy['×'] = [a, b];
        scores['×'] = Math.max(scores['×'], 0.6);
      }
    }
  }
  if (units.length === 1 && isDiagonal(units[0])) {
    const clean = units[0].straightness >= 0.85;
    const score = clean ? 0.9 : 0.65;
    if (scores['×'] < score) usedBy['×'] = [units[0]];
    scores['×'] = Math.max(scores['×'], score);
  }

  const ranked = rank(scores);
  const top = ranked[0];
  if (top.confidence === 0) return null;

  /**
   * A plus drawn in one motion can hide a divide: if the pen left a short mark
   * near the crossbar, the shape may be a "÷" whose marks the split could not
   * resolve, so the reading is offered for correction instead of asserted.
   */
  let confidence = top.confidence;
  if (top.op === '+' && decomposed && marks.length > 0) confidence = Math.min(confidence, 0.65);

  /**
   * A stroke that drew several parts has to be explained by the reading it got.
   * A digit written where an operator belongs (a 4 is a bar, a stem and a
   * diagonal) leaves a long part over, and is better handed to the digit reader.
   */
  const used = usedBy[top.op];
  if (decomposed && raw.length === 1 && used.length > 0) {
    const usedLongest = Math.max(...used.map((s) => s.length));
    const stray = units.filter((s) => used.indexOf(s) < 0 && s.length > usedLongest);
    if (stray.length > 0) return null;
  }

  const settled =
    top.op === '×' ? units.length >= 2 : top.op === '+' || top.op === '÷' ? confidence >= 0.9 : false;

  return {
    op: top.op,
    confidence,
    alternatives: ranked.map((a) => (a.op === top.op ? { ...a, confidence } : a)),
    uncertain: confidence < 0.7,
    settled,
  };
}

export const OPERATOR_LABEL: Record<OperatorSymbol, string> = { '+': '+', '−': '−', '×': '×', '÷': '÷' };

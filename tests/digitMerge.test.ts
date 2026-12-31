/**
 * Two strokes, one digit.
 *
 * People lift the pen inside a digit: a 4 is a stem and a bar, a 5 is a bar and
 * a belly, a 7 is a bar and a leg. Those strokes are written over each other.
 * Two digits are written side by side, so the second one starts beside the
 * first. The tests below are that claim, measured: every digit written the two
 * stroke way joins and reads as itself, two digits at any spacing stay two, and
 * a minus drawn after a digit is still an operator.
 *
 * Run: npm test
 */
import { boxOf, recognize, rasterize, rasterizeStrokes, type Point } from '../src/lib/recognizer';
import { decideDigitContinuation, decideHeldDigit, readGlyph } from '../src/lib/digitMerge';

let failures = 0;
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const P = (x: number, y: number): Point => ({ x, y });
function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number, n = 24): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= n; i += 1) {
    const a = from + ((to - from) * i) / n;
    out.push(P(cx + rx * Math.cos(a), cy + ry * Math.sin(a)));
  }
  return out;
}
function line(x1: number, y1: number, x2: number, y2: number, n = 12): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= n; i += 1) out.push(P(x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n));
  return out;
}

// digits as a finger writes them, one stroke each
const single: Record<number, Point[]> = {
  0: arc(50, 50, 24, 34, -Math.PI / 2, -Math.PI / 2 - Math.PI * 1.96),
  1: line(52, 12, 46, 88),
  2: [...arc(50, 32, 22, 18, Math.PI, Math.PI * 2), ...line(72, 34, 26, 84), ...line(26, 84, 76, 84)],
  3: [...arc(50, 30, 18, 16, Math.PI * 1.11, Math.PI * 2.5), ...arc(50, 66, 22, 22, Math.PI * 1.5, Math.PI * 2.89)],
  4: [...line(62, 12, 26, 62), ...line(26, 62, 78, 62), ...line(64, 40, 62, 90)],
  5: [...line(74, 14, 30, 14), ...line(30, 14, 28, 46), ...arc(50, 64, 22, 20, Math.PI, Math.PI * 0.15)],
  6: [...arc(50, 50, 22, 36, -Math.PI / 3, Math.PI / 2 - Math.PI * 1.16), ...arc(50, 68, 18, 18, Math.PI / 2, Math.PI * 2.5)],
  7: [...line(24, 14, 78, 14), ...line(78, 14, 40, 90)],
  8: [...arc(50, 28, 17, 15, Math.PI * 0.5, Math.PI * 4.3), ...arc(50, 64, 21, 21, Math.PI * 1.5, Math.PI * 3.6)],
  9: [...arc(50, 32, 20, 18, Math.PI * 0.2, Math.PI * 2.15), ...line(70, 34, 66, 90)],
};

/** the same digits, split where a pen actually leaves the paper */
const twoStroke: { name: string; label: number; strokes: Point[][] }[] = [
  { name: '4: diagonal and bar, then stem', label: 4, strokes: [[...line(62, 12, 26, 62), ...line(26, 62, 78, 62)], line(64, 40, 62, 90)] },
  { name: '4: stem, then diagonal and bar', label: 4, strokes: [line(64, 40, 62, 90), [...line(62, 12, 26, 62), ...line(26, 62, 78, 62)]] },
  { name: '4: stem, then bar', label: 4, strokes: [line(64, 40, 62, 90), line(26, 62, 78, 62)] },
  { name: '4: bar, then stem', label: 4, strokes: [line(26, 62, 78, 62), line(64, 40, 62, 90)] },
  { name: '5: bar, then down and belly', label: 5, strokes: [line(74, 14, 30, 14), [...line(30, 14, 28, 46), ...arc(50, 64, 22, 20, Math.PI, Math.PI * 0.15)]] },
  { name: '5: bar and down, then belly', label: 5, strokes: [[...line(74, 14, 30, 14), ...line(30, 14, 28, 46)], arc(50, 64, 22, 20, Math.PI, Math.PI * 0.15)] },
  { name: '5: bar, then belly from the bar', label: 5, strokes: [line(74, 14, 30, 14), [...line(28, 20, 28, 46), ...arc(50, 64, 22, 20, Math.PI, Math.PI * 0.15)]] },
  { name: '7: bar, then leg', label: 7, strokes: [line(24, 14, 78, 14), line(78, 14, 40, 90)] },
  { name: '7: bar, then leg, bar ending early', label: 7, strokes: [line(24, 14, 70, 16), line(72, 16, 40, 90)] },
];

function shift(strokes: Point[][], dx: number, dy = 0): Point[][] {
  return strokes.map((s) => s.map((p) => P(p.x + dx, p.y + dy)));
}
function jitter(strokes: Point[][], amp: number): Point[][] {
  return strokes.map((s) => s.map((p) => P(p.x + (Math.random() - 0.5) * amp, p.y + (Math.random() - 0.5) * amp)));
}
function scaled(strokes: Point[][], k: number): Point[][] {
  return strokes.map((s) => s.map((p) => P(p.x * k, p.y * k)));
}
function heightOf(strokes: Point[][]): number {
  return boxOf(strokes).h;
}
/** put `b` so its left edge sits `gap` px right of `a`'s right edge */
function beside(a: Point[][], b: Point[][], gap: number): Point[][] {
  return shift(b, boxOf(a).maxX + gap - boxOf(b).minX);
}

// --- 1. a digit written in two strokes reads as that digit ----------------
for (const sample of twoStroke) {
  for (const amp of [0, 2.5]) {
    for (const k of [0.8, 1.2]) {
      const strokes = jitter(scaled(sample.strokes, k), amp);
      const decision = decideDigitContinuation([strokes[0]], strokes[1]);
      const read = decision.reading;
      check(
        `${sample.name} (jitter ${amp}px, scale ${k})`,
        decision.merge && read?.digit === sample.label,
        read ? `-> ${read.digit} (${(read.confidence * 100).toFixed(0)}%)${decision.flag ? ' flagged' : ''}` : `-> kept apart (${decision.why})`,
      );
    }
  }
}

// --- 2. a three-stroke 4 is still one digit ------------------------------
for (const amp of [0, 2]) {
  const strokes = jitter([
    line(62, 12, 26, 62),
    line(26, 62, 78, 62),
    line(64, 40, 62, 90),
  ], amp);
  let glyph: Point[][] = [strokes[0]];
  let joined = true;
  for (let i = 1; i < strokes.length; i += 1) {
    const decision = decideDigitContinuation(glyph, strokes[i]);
    if (!decision.merge) {
      joined = false;
      break;
    }
    glyph = [...glyph, strokes[i]];
  }
  const read = readGlyph(glyph);
  check(`4 in three strokes (jitter ${amp}px)`, joined && read.digit === 4, `-> ${read.digit} (${(read.confidence * 100).toFixed(0)}%)`);
}

// --- 3. two digits side by side never join, however close ----------------
const pairs: [number, number][] = [
  [1, 2], [3, 4], [4, 5], [7, 4], [1, 1], [5, 7], [4, 4], [2, 1], [9, 1], [1, 0],
  [6, 1], [3, 5], [7, 7], [5, 5], [8, 1], [0, 1], [9, 4], [2, 3], [6, 5], [3, 3],
];
for (const gapFrac of [0, 0.02, 0.05, 0.1, 0.2]) {
  let merged = 0;
  let worst = '';
  for (const [a, b] of pairs) {
    const A = jitter([single[a]], 2);
    const B = beside(A, jitter([single[b]], 2), gapFrac * heightOf(A));
    const decision = decideDigitContinuation(A, B[0]);
    if (decision.merge) {
      merged += 1;
      worst = `${a}${b}`;
    }
  }
  check(`two digits stay two at a gap of ${gapFrac} of their height`, merged === 0, merged ? `${merged} joined, e.g. ${worst}` : `${pairs.length} pairs`);
}

// 345 written as three digits in a row stays three digits
{
  let joined = 0;
  let prev: Point[][] = [single[3]];
  for (const d of [4, 5]) {
    const next = beside(prev, [single[d]], 0.05 * heightOf(prev));
    if (decideDigitContinuation(prev, next[0]).merge) joined += 1;
    prev = [...prev, ...next];
  }
  check('345 stays three digits', joined === 0, joined ? `${joined} joins` : '');
}

// --- 4. a minus after a digit is an operator, not a stroke of the digit ---
for (const gapFrac of [0.02, 0.05, 0.1, 0.3]) {
  let merged = 0;
  for (const a of [0, 1, 4, 5, 7, 9]) {
    const A = [single[a]];
    const minus = shift([line(0, 0, 60, 0)], boxOf(A).maxX + gapFrac * heightOf(A));
    if (decideDigitContinuation(A, minus[0]).merge) merged += 1;
  }
  check(`a minus after a digit stays an operator at gap ${gapFrac}`, merged === 0, merged ? `${merged} joined` : '');
}

// --- 5. the digit after a two-stroke digit is its own digit --------------
for (const sample of twoStroke) {
  let merged = 0;
  for (const gapFrac of [0.02, 0.1]) {
    const next = beside(sample.strokes, [single[6]], gapFrac * heightOf(sample.strokes));
    if (decideDigitContinuation(sample.strokes, next[0]).merge) merged += 1;
  }
  check(`a digit after a two-stroke ${sample.label} stays separate`, merged === 0, merged ? `${merged} joined` : '');
}

// --- 6. nothing regressed on single strokes ------------------------------
let digitOk = 0;
for (let d = 0; d <= 9; d += 1) {
  const r = recognize(single[d]);
  if (r.digit === d) digitOk += 1;
  else console.log(`     single-stroke ${d} -> ${r.digit}`);
}
check('every single-stroke digit still reads as itself', digitOk === 10, `${digitOk}/10`);

// --- 7. joined ink is drawn without a line that was never written -------
{
  const a = line(20, 20, 20, 80);
  const b = line(40, 30, 80, 30);
  const joined = rasterizeStrokes([a, b]);
  const bridged = rasterize([...a, ...b]); // what concatenating the strokes would do
  const differs = joined.some((v, i) => Math.abs(v - bridged[i]) > 0.01);
  check('strokes are rasterised separately, not joined end to end', differs);
  const same = rasterize(single[7]).every((v, i) => Math.abs(v - rasterizeStrokes([single[7]])[i]) < 1e-9);
  check('one stroke rasterises exactly as before', same);
}

// --- 8. a two-stroke digit written where an operator is expected ----------
// its first stroke is held by the operator reader as a possible minus
{
  const bar = line(74, 14, 30, 14);
  const leg = line(78, 14, 40, 90);
  const belly = [...line(30, 14, 28, 46), ...arc(50, 64, 22, 20, Math.PI, Math.PI * 0.15)];
  const held = decideHeldDigit([bar], leg);
  check('a 7 written after a digit: bar then leg joins it', held.merge && held.reading?.digit === 7, held.reading ? `-> ${held.reading.digit}` : `-> ${held.why}`);
  const held5 = decideHeldDigit([bar], belly);
  check('a 5 written after a digit: bar then belly joins it', held5.merge && held5.reading?.digit === 5, held5.reading ? `-> ${held5.reading.digit}` : `-> ${held5.why}`);

  // the marks of a divide are short, and a short stroke never finishes a digit
  const divideBar = line(20, 100, 180, 100);
  const mark = [P(100, 60), P(102, 62), P(103, 61)];
  check('a divide mark does not join the bar as a digit', decideHeldDigit([divideBar], mark).merge === false);

  // a shape that is an operator stays an operator
  const stem = line(64, 40, 62, 90);
  const bar4 = line(26, 62, 78, 62);
  check('a stem crossed by a bar stays a plus, not a 4', decideHeldDigit([stem], bar4).merge === false);
  const cross = decideHeldDigit([line(40, 40, 160, 160)], line(160, 40, 40, 160));
  check('two crossing diagonals stay a times', cross.merge === false);
}

console.log(failures === 0 ? '\nall digit-merge checks passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);

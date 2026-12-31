/**
 * Operator recognition is geometric, so it can be tested exactly: one stroke
 * for a minus, a crossing pair for a plus, two diagonals for a times, and a
 * horizontal with a mark above and below for a divide.
 *
 * Run: npm test
 */
import { classifyOperator } from '../src/lib/operators';
import type { Point } from '../src/lib/recognizer';

let failures = 0;
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const P = (x: number, y: number): Point => ({ x, y });
function line(x1: number, y1: number, x2: number, y2: number, n = 16): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= n; i += 1) out.push(P(x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n));
  return out;
}
const dot = (x: number, y: number): Point[] => [P(x, y), P(x + 2, y + 2), P(x + 3, y + 1)];

const H = line(20, 100, 180, 100);
const V = line(100, 24, 100, 176);
const DIAG1 = line(40, 40, 160, 160);
const DIAG2 = line(160, 40, 40, 160);

function expectOp(name: string, strokes: Point[][], expected: string) {
  const guess = classifyOperator(strokes);
  check(name, guess?.op === expected, guess ? `-> ${guess.op} (${(guess.confidence * 100).toFixed(0)}%)` : '-> null');
}

expectOp('minus from one horizontal stroke', [H], '−');
expectOp('plus from a horizontal and a vertical', [H, V], '+');
expectOp('times from two diagonals', [DIAG1, DIAG2], '×');
expectOp('divide from a horizontal with two marks', [H, dot(100, 60), dot(100, 140)], '÷');

// sloppy but readable: the strokes do not cross exactly
expectOp('plus from strokes that nearly cross', [line(20, 104, 180, 96), line(96, 24, 104, 176)], '+');
expectOp('times from uneven diagonals', [line(34, 46, 158, 168), line(150, 34, 44, 152)], '×');
expectOp('minus drawn at a slight angle', [line(20, 110, 180, 92)], '−');

// the order the strokes arrive in must not matter
expectOp('plus in reverse stroke order', [V, H], '+');
expectOp('divide with marks drawn first', [dot(100, 60), dot(100, 140), H], '÷');

// one continuous motion: the same operators, drawn without lifting the finger
const plusOneMotion = [
  ...line(20, 100, 180, 100),
  ...line(180, 100, 100, 100), // back over the bar to its middle
  ...line(100, 100, 100, 24),
  ...line(100, 24, 100, 176),
];
const plusOneMotionFromTop = [...line(100, 24, 100, 176), ...line(100, 176, 100, 100), ...line(100, 100, 20, 100), ...line(20, 100, 180, 100)];
const divideOneMotion = [
  ...line(20, 100, 180, 100),
  ...line(180, 100, 104, 62),
  ...line(104, 62, 92, 60),
  ...line(92, 60, 116, 60),
  ...line(116, 60, 100, 138),
  ...line(100, 138, 88, 140),
  ...line(88, 140, 112, 140),
];
expectOp('plus drawn in one motion, bar first', [plusOneMotion], '+');
expectOp('plus drawn in one motion, crossbar first', [plusOneMotionFromTop], '+');
expectOp('divide drawn in one motion', [divideOneMotion], '÷');
expectOp('times drawn as a single diagonal', [line(40, 40, 160, 160)], '×');
expectOp('times drawn as a single diagonal the other way', [line(160, 40, 40, 160)], '×');

// a single diagonal is the fast way to write times, so it is read as times
const single = classifyOperator([line(40, 40, 160, 160)]);
check('a lone diagonal reads as times, confidently', !!single && single.op === '×' && single.confidence >= 0.85 && !single.uncertain, single ? `${single.op} ${(single.confidence * 100).toFixed(0)}%` : 'null');
check('a lone diagonal is still not settled, so a second one can join it', !!single && !single.settled);

// the two-stroke forms are unchanged
const twoDiagonals = classifyOperator([DIAG1, DIAG2]);
check('two crossing diagonals are a settled times', !!twoDiagonals && twoDiagonals.op === '×' && twoDiagonals.settled);
const oneMotionPlus = classifyOperator([plusOneMotion]);
check('a plus drawn in one motion is settled', !!oneMotionPlus && oneMotionPlus.op === '+' && oneMotionPlus.settled);
const loneMinus = classifyOperator([H]);
check('a lone horizontal is not settled: it may still become a plus or a divide', !!loneMinus && loneMinus.op === '−' && !loneMinus.settled);

// a digit written where an operator belongs must not be read as an operator
const GLYPHS: Record<number, Point[]> = {
  1: line(52, 12, 46, 88),
  2: [...line(24, 26, 74, 26), ...line(74, 26, 26, 84), ...line(26, 84, 76, 84)],
  4: [...line(62, 12, 26, 62), ...line(26, 62, 78, 62), ...line(64, 40, 62, 90)],
  7: [...line(24, 14, 78, 14), ...line(78, 14, 40, 90)],
  9: [...line(70, 34, 66, 90), ...line(66, 90, 30, 60)],
};
for (const [value, glyph] of Object.entries(GLYPHS)) {
  const guess = classifyOperator([glyph]);
  check(`a ${value} written where an operator belongs is not a confident operator`, !guess || guess.uncertain, guess ? `${guess.op} ${(guess.confidence * 100).toFixed(0)}%` : 'null');
}

// ambiguity is reported, not hidden
const halfDivide = classifyOperator([H, dot(100, 60)]);
check('a horizontal with one mark is flagged uncertain', !!halfDivide && halfDivide.uncertain, halfDivide ? `${halfDivide.op}` : 'null');
const oneDot = classifyOperator([dot(50, 50)]);
check('a lone dot does not produce a confident operator', !oneDot || oneDot.uncertain, oneDot ? `${oneDot.op} ${(oneDot.confidence * 100).toFixed(0)}%` : 'null');

// every guess carries its runner-up, so the UI can offer a correction
const plus = classifyOperator([H, V]);
check('all four operators come back so the UI can offer a correction', !!plus && plus.alternatives.length === 4, plus ? plus.alternatives.map((a) => `${a.op}${(a.confidence * 100).toFixed(0)}`).join(' ') : 'null');

console.log(failures === 0 ? '\nall operator checks passed' : `\n${failures} operator check(s) failed`);
process.exit(failures === 0 ? 0 : 1);

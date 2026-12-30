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

// ambiguity is reported, not hidden
const single = classifyOperator([DIAG1]);
check('a lone diagonal is flagged uncertain', !!single && single.uncertain, single ? `${single.op} ${(single.confidence * 100).toFixed(0)}%` : 'null');
const halfDivide = classifyOperator([H, dot(100, 60)]);
check('a horizontal with one mark is flagged uncertain', !!halfDivide && halfDivide.uncertain, halfDivide ? `${halfDivide.op}` : 'null');
const oneDot = classifyOperator([dot(50, 50)]);
check('a lone dot does not produce a confident operator', !oneDot || oneDot.uncertain, oneDot ? `${oneDot.op} ${(oneDot.confidence * 100).toFixed(0)}%` : 'null');

// every guess carries its runner-up, so the UI can offer a correction
const plus = classifyOperator([H, V]);
check('all four operators come back so the UI can offer a correction', !!plus && plus.alternatives.length === 4, plus ? plus.alternatives.map((a) => `${a.op}${(a.confidence * 100).toFixed(0)}`).join(' ') : 'null');

console.log(failures === 0 ? '\nall operator checks passed' : `\n${failures} operator check(s) failed`);
process.exit(failures === 0 ? 0 : 1);

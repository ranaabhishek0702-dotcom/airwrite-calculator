/**
 * Continuous writing: the strokes of one operator and the digit after it arrive
 * back to back, with no pause to separate them. These checks drive the same
 * sequence the page does - the operator buffer decides by shape, the digit
 * reader takes whatever the buffer does not claim - and assert the expression
 * that comes out.
 *
 * Nothing here uses a timer: the buffer is only flushed at the end, which is the
 * worst case for the old wait-for-a-gap approach and the normal case for a hand.
 *
 * Run: npm test
 */
import { OperatorBuffer } from '../src/lib/operatorBuffer';
import { canExtendOperator, canStartOperator, classifyOperator } from '../src/lib/operators';
import { pathLength, recognize, type Point } from '../src/lib/recognizer';
import { evaluate, expectedInput, expressionText, type OperatorSymbol, type Token } from '../src/lib/expr';

let failures = 0;
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const P = (x: number, y: number): Point => ({ x, y });
function line(x1: number, y1: number, x2: number, y2: number, n = 14): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= n; i += 1) out.push(P(x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n));
  return out;
}
function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number, n = 24): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= n; i += 1) {
    const a = from + ((to - from) * i) / n;
    out.push(P(cx + rx * Math.cos(a), cy + ry * Math.sin(a)));
  }
  return out;
}
const place = (points: Point[], ox: number, oy: number, s = 1) => points.map((p) => P(ox + p.x * s, oy + p.y * s));

// single-stroke digits, the same shapes the recogniser test uses
const GLYPH: Record<number, Point[]> = {
  1: line(52, 12, 46, 88),
  2: [...arc(50, 32, 22, 18, Math.PI, Math.PI * 2), ...line(72, 34, 26, 84), ...line(26, 84, 76, 84)],
  3: [...arc(46, 32, 20, 16, -Math.PI * 0.75, Math.PI * 0.5), ...arc(46, 66, 22, 20, -Math.PI * 0.5, Math.PI * 0.78)],
  4: [...line(62, 12, 26, 62), ...line(26, 62, 78, 62), ...line(64, 40, 62, 90)],
  6: [...arc(50, 50, 22, 36, -Math.PI / 3, Math.PI / 2 - Math.PI * 1.16), ...arc(50, 68, 18, 18, Math.PI / 2, Math.PI * 2.5)],
  7: [...line(24, 14, 78, 14), ...line(78, 14, 40, 90)],
  8: [...arc(50, 28, 17, 15, Math.PI * 0.5, Math.PI * 4.3), ...arc(50, 64, 21, 21, Math.PI * 1.5, Math.PI * 3.6)],
  9: [...arc(50, 32, 20, 18, Math.PI * 0.2, Math.PI * 2.15), ...line(70, 34, 66, 90)],
};
const digit = (d: number, ox: number, oy = 110) => place(GLYPH[d], ox, oy);
const CY = 150;
const MIN_DIGIT_STROKE = 20;

const minus = [line(210, CY, 330, CY)];
const plus = [line(210, CY, 330, CY), line(270, CY - 55, 270, CY + 55)];
const plusVerticalFirst = [line(270, CY - 55, 270, CY + 55), line(210, CY, 330, CY)];
const times = [line(215, CY - 50, 325, CY + 50), line(325, CY - 50, 215, CY + 50)];
const divide = [line(210, CY, 330, CY), line(260, CY - 45, 284, CY - 45), line(260, CY + 45, 284, CY + 45)];
const divideSmallMarks = [line(210, CY, 330, CY), line(266, CY - 45, 278, CY - 45), line(266, CY + 45, 278, CY + 45)];

/**
 * The page's stroke path, without React and without timers: the operator buffer
 * gets first refusal while an operator is expected, everything else is a digit.
 */
function write(strokes: Point[][]) {
  const buffer = new OperatorBuffer();
  const tokens: Token[] = [];
  let id = 0;
  const addDigit = (value: number) => tokens.push({ id: `t${(id += 1)}`, kind: 'digit', value });
  const addOperator = (value: OperatorSymbol, uncertain: boolean) =>
    tokens.push({ id: `t${(id += 1)}`, kind: 'operator', value, uncertain });

  const apply = (r: ReturnType<OperatorBuffer['feed']>) => {
    if (r.operator) addOperator(r.operator.op, r.operator.uncertain);
    if (r.orphan) addDigit(recognize(r.orphan).digit);
  };

  for (const stroke of strokes) {
    if (expectedInput(tokens) === 'operator') {
      const result = buffer.feed(stroke);
      apply(result);
      if (result.consumed) continue;
    }
    if (pathLength(stroke) < MIN_DIGIT_STROKE) continue;
    addDigit(recognize(stroke).digit);
  }
  apply(buffer.flush());
  return tokens;
}

function expectSum(name: string, strokes: Point[][], expected: string, answer: string) {
  const tokens = write(strokes);
  const text = expressionText(tokens);
  const result = evaluate(tokens);
  const got = result && result.ok ? result.text : result && !result.ok ? result.error : 'none';
  check(name, text === expected && got === answer, `-> "${text}" = ${got}`);
}

// each operator drawn in one continuous motion: no lift between the parts
const plusOne = [...line(210, CY, 330, CY), ...line(330, CY, 270, CY), ...line(270, CY, 270, CY - 55), ...line(270, CY - 55, 270, CY + 55)];
const plusOneFromTop = [...line(270, CY - 55, 270, CY + 55), ...line(270, CY + 55, 270, CY), ...line(270, CY, 210, CY), ...line(210, CY, 330, CY)];
const timesOne = [line(215, CY - 50, 325, CY + 50)];
const divideOne = [
  ...line(210, CY, 330, CY),
  ...line(330, CY, 274, CY - 40),
  ...line(274, CY - 40, 262, CY - 42),
  ...line(262, CY - 42, 286, CY - 42),
  ...line(286, CY - 42, 270, CY + 40),
  ...line(270, CY + 40, 258, CY + 42),
  ...line(258, CY + 42, 282, CY + 42),
];

// the four sums, written without a pause between any two strokes
expectSum('6 + 7, continuous', [digit(6, 40), ...plus, digit(7, 380)], '6 + 7', '13');
expectSum('6 × 7, continuous', [digit(6, 40), ...times, digit(7, 380)], '6 × 7', '42');
expectSum('8 ÷ 2, continuous', [digit(8, 40), ...divide, digit(2, 380)], '8 ÷ 2', '4');
expectSum('9 − 4, continuous', [digit(9, 40), ...minus, digit(4, 380)], '9 − 4', '5');

// the order the two strokes of a plus arrive in must not matter
expectSum('6 + 7, crossbar drawn first', [digit(6, 40), ...plusVerticalFirst, digit(7, 380)], '6 + 7', '13');

// the same sums with each operator drawn in one motion, still with no gap at all
expectSum('6 + 7, plus in one motion', [digit(6, 40), plusOne, digit(7, 380)], '6 + 7', '13');
expectSum('6 + 7, plus in one motion, crossbar first', [digit(6, 40), plusOneFromTop, digit(7, 380)], '6 + 7', '13');
expectSum('6 × 7, times as a single diagonal', [digit(6, 40), ...timesOne, digit(7, 380)], '6 × 7', '42');
expectSum('8 ÷ 2, divide in one motion', [digit(8, 40), divideOne, digit(2, 380)], '8 ÷ 2', '4');

// a divide with small marks, which a hand actually draws
expectSum('8 ÷ 2, small marks', [digit(8, 40), ...divideSmallMarks, digit(2, 380)], '8 ÷ 2', '4');

// digits written one after another join into one number, through the real stroke path
expectSum('12 + 34, continuous', [digit(1, 40), digit(2, 130), ...plus, digit(3, 380), digit(4, 470)], '12 + 34', '46');
expectSum('7 × 8, continuous', [digit(7, 40), ...times, digit(8, 380)], '7 × 8', '56');
expectSum('12 − 34, continuous', [digit(1, 40), digit(2, 130), ...minus, digit(3, 380), digit(4, 470)], '12 − 34', '-22');
const threeDigits = write([digit(1, 40), digit(2, 130), digit(3, 220)]);
check('1 then 2 then 3 is one number', expressionText(threeDigits) === '123', `-> "${expressionText(threeDigits)}"`);
check(
  'a digit written after a number joins it rather than replacing it',
  threeDigits.filter((t) => t.kind === 'digit').length === 3,
  `-> ${threeDigits.length} tokens`,
);

// a minus with a 1 written straight after it must not become a plus
expectSum('9 − 1, the 1 starts at the end of the minus', [digit(9, 40), ...minus, digit(1, 300)], '9 − 1', '8');
expectSum('9 − 1, the 1 overlaps the end of the minus', [digit(9, 40), ...minus, digit(1, 272)], '9 − 1', '8');

// the digit after an operator is never swallowed, whatever the operator was
for (const [label, op] of [
  ['−', minus],
  ['+', plus],
  ['×', times],
  ['÷', divide],
] as [string, Point[][]][]) {
  const tokens = write([digit(6, 40), ...op, digit(4, 380)]);
  const text = expressionText(tokens);
  check(`the digit after ${label} survives`, text === `6 ${label} 4`, `-> "${text}"`);
}

// an operator at the end of a sum is still read, from what was held
const trailing = write([digit(9, 40), ...minus]);
check('a trailing minus is read when nothing follows', expressionText(trailing) === '9 −', `-> "${expressionText(trailing)}"`);

// the digits themselves are untouched: every glyph still reads as its digit
for (const value of [1, 2, 4, 6, 7, 8, 9]) {
  const tokens = write([digit(value, 40)]);
  check(`the digit ${value} still reads as ${value}`, expressionText(tokens) === String(value), `-> "${expressionText(tokens)}"`);
}

// a curved stroke is a digit straight away, never a half-drawn operator
check('a curved stroke cannot start an operator', !canStartOperator(digit(6, 40)) && !canStartOperator(digit(8, 40)));
check('a straight stroke can start an operator', canStartOperator(line(10, 10, 120, 10)) && canStartOperator(line(60, 10, 60, 120)));

// the geometry that keeps a minus and a plus apart
check('a crossbar through the middle extends a minus', canExtendOperator([line(210, CY, 330, CY)], line(270, CY - 55, 270, CY + 55)));
check(
  'a 1 written past the end of a minus does not extend it',
  !canExtendOperator([line(210, CY, 330, CY)], line(350, CY - 55, 350, CY + 55)),
);
check(
  'a 1 crossing the last stretch of a minus does not extend it',
  !canExtendOperator([line(210, CY, 330, CY)], line(322, CY - 55, 322, CY + 55)),
);
const endCross = classifyOperator([line(210, CY, 330, CY), line(322, CY - 55, 322, CY + 55)]);
check('a crossbar at the end of a horizontal is not read as a plus', !endCross || endCross.op !== '+', endCross ? endCross.op : 'null');

console.log(failures === 0 ? '\nall continuous-writing checks passed' : `\n${failures} continuous-writing check(s) failed`);
process.exit(failures === 0 ? 0 : 1);

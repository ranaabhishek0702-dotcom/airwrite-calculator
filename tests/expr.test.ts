/**
 * Pressing = has to answer every time, not only when the running answer is
 * already on screen. These checks cover the three cases a user hits: a whole
 * sum, a sum whose last operator is still being read, and a sum that is not
 * finished - where = works out the part that is complete and says what is
 * missing instead of staying silent.
 *
 * Run: npm test
 */
import {
  backspace,
  expressionText,
  groupTokens,
  nextId,
  pressEquals,
  type OperatorSymbol,
  type Token,
} from '../src/lib/expr';

let failures = 0;
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const d = (value: number): Token => ({ id: nextId(), kind: 'digit', value });
const o = (value: OperatorSymbol): Token => ({ id: nextId(), kind: 'operator', value });
const expr = (...parts: (number | OperatorSymbol)[]): Token[] =>
  parts.map((p) => (typeof p === 'number' ? d(p) : o(p)));

const show = (pressed: ReturnType<typeof pressEquals>): string =>
  pressed.status === 'ok'
    ? `${pressed.text}${pressed.note ? ` (${pressed.note})` : ''}`
    : pressed.status === 'error'
      ? `error: ${pressed.error}`
      : `incomplete: ${pressed.note}`;

function expectOk(name: string, tokens: Token[], text: string, note?: string) {
  const pressed = pressEquals(tokens);
  const ok =
    pressed.status === 'ok' && pressed.text === text && (note ? Boolean(pressed.note?.includes(note)) : !pressed.note);
  check(name, ok, `-> ${show(pressed)}`);
}

function expectError(name: string, tokens: Token[], error: string) {
  const pressed = pressEquals(tokens);
  check(name, pressed.status === 'error' && pressed.error === error, `-> ${show(pressed)}`);
}

function expectIncomplete(name: string, tokens: Token[], contains: string) {
  const pressed = pressEquals(tokens);
  check(name, pressed.status === 'incomplete' && pressed.note.includes(contains), `-> ${show(pressed)}`);
}

// whole sums: the same answers the running line already shows
expectOk('6 + 7', expr(6, '+', 7), '13');
expectOk('6 x 7', expr(6, '×', 7), '42');
expectOk('8 / 2', expr(8, '÷', 2), '4');
expectOk('9 - 4', expr(9, '−', 4), '5');
expectOk('x and / before + and -', expr(2, '+', 3, '×', 4), '14');
expectOk('a longer sum', expr(6, '+', 7, '×', 8, '−', 9, '÷', 3), '59');

// one number on its own is an answer, like any calculator
expectOk('a single digit', expr(7), '7');

// a sum whose last operator is still being read: work out what is complete
expectOk('7 x with nothing after it', expr(7, '×'), '7', '×');
expectOk('6 + 7 x with nothing after it', expr(6, '+', 7, '×'), '13', '×');
expectOk('9 - with nothing after it', expr(9, '−'), '9', '−');

// unfinished in other ways: say so, do not stay silent
expectIncomplete('nothing written', [], 'nothing written');
expectIncomplete('only an operator', expr('+'), 'needs a number');
// digits written one after another are one number, not two numbers side by side
expectOk('1 then 2 is twelve', expr(1, 2), '12');
expectOk('12 + 34', expr(1, 2, '+', 3, 4), '46');
expectOk('a three-digit number on its own', expr(3, 4, 5), '345');
expectOk('multi-digit on both sides', expr(1, 2, '×', 3), '36');
expectOk('x and / still before + and -', expr(1, 2, '+', 3, 4, '×', 2), '80');
expectOk('a multi-digit sum whose last operator is still being read', expr(1, 2, '+', 3, 4, '×'), '46', '×');
expectOk('a number that starts with a zero', expr(0, 5, '+', 5), '10');
expectOk('a long sum of long numbers', expr(1, 0, 0, '+', 2, 0, 0, '×', 2), '500');

// a real error still reads as an error
expectError('divide by zero', expr(7, '÷', 0), 'cannot divide by zero');

// ⌫ takes back one digit at a time, so a number keeps the digits before it
check('backspace takes one digit off a number', expressionText(backspace(expr(3, 4, 5))) === '34', `-> "${expressionText(backspace(expr(3, 4, 5)))}"`);
check('backspace again', expressionText(backspace(backspace(expr(3, 4, 5)))) === '3');
check('backspace takes the operator off', expressionText(backspace(expr(1, 2, '+'))) === '12');
check('backspace on an empty line stays empty', backspace([]).length === 0);
check('backspace leaves the answer workable', pressEquals(backspace(expr(1, 2, '+', 3, 4)))?.status === 'ok');

// the grouping the page renders: 12 + 34 is three things, not five
const groups = groupTokens(expr(1, 2, '+', 3, 4));
check(
  'digits group into numbers',
  groups.length === 3 && groups[0].kind === 'number' && groups[1].kind === 'operator' && groups[2].kind === 'number',
  `-> ${groups.length} groups`,
);

if (failures > 0) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nall = checks passed');

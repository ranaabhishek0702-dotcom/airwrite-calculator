/**
 * Pressing = has to answer every time, not only when the running answer is
 * already on screen. These checks cover the three cases a user hits: a whole
 * sum, a sum whose last operator is still being read, and a sum that is not
 * finished - where = works out the part that is complete and says what is
 * missing instead of staying silent.
 *
 * Run: npm test
 */
import { nextId, pressEquals, type OperatorSymbol, type Token } from '../src/lib/expr';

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
expectIncomplete('two numbers side by side', expr(1, 2), 'side by side');
expectIncomplete('two numbers after an operator', expr(6, '+', 1, 2), 'side by side');

// a real error still reads as an error
expectError('divide by zero', expr(7, '÷', 0), 'cannot divide by zero');

if (failures > 0) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nall = checks passed');

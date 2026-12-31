import type { Candidate } from './recognizer';

export type OperatorSymbol = '+' | '−' | '×' | '÷';

export type DigitToken = {
  id: string;
  kind: 'digit';
  value: number;
  confidence?: number;
  alternatives?: Candidate[];
  uncertain?: boolean;
};

export type OperatorToken = {
  id: string;
  kind: 'operator';
  value: OperatorSymbol;
  confidence?: number;
  alternatives?: { op: OperatorSymbol; confidence: number }[];
  uncertain?: boolean;
};

export type Token = DigitToken | OperatorToken;

/**
 * Digits stay one token per stroke so that each one can still be corrected on
 * its own, but they are read as a single number: 1 then 2 is twelve, not two
 * numbers side by side. Grouping is how the rest of the app sees that.
 */
export type NumberToken = { kind: 'number'; digits: DigitToken[] };
export type Group = NumberToken | OperatorToken;

let counter = 0;
export function nextId(): string {
  counter += 1;
  return `t${counter}`;
}

export const isOperator = (t: Token): t is OperatorToken => t.kind === 'operator';

/** What the next stroke should be: a digit, or an operator. */
export function expectedInput(tokens: Token[]): 'digit' | 'operator' {
  const last = tokens[tokens.length - 1];
  return last && !isOperator(last) ? 'operator' : 'digit';
}

/** Consecutive digit tokens collapse into one number; operators stay as they are. */
export function groupTokens(tokens: Token[]): Group[] {
  const groups: Group[] = [];
  for (const token of tokens) {
    if (isOperator(token)) {
      groups.push(token);
      continue;
    }
    const last = groups[groups.length - 1];
    if (last && last.kind === 'number') last.digits.push(token);
    else groups.push({ kind: 'number', digits: [token] });
  }
  return groups;
}

/** The value of the digits written so far: 1, then 2, is 12. */
export function numberValue(digits: DigitToken[]): number {
  if (digits.length === 0) return NaN;
  return Number(digits.map((d) => String(d.value)).join(''));
}

export function expressionText(tokens: Token[]): string {
  return groupTokens(tokens)
    .map((g) => (g.kind === 'number' ? String(numberValue(g.digits)) : g.value))
    .join(' ');
}

/** ⌫ takes back one stroke: the last digit of the number being written, or the last operator. */
export function backspace(tokens: Token[]): Token[] {
  return tokens.slice(0, -1);
}

function apply(a: number, op: OperatorSymbol, b: number): number {
  switch (op) {
    case '+':
      return a + b;
    case '−':
      return a - b;
    case '×':
      return a * b;
    case '÷':
      return a / b;
    default:
      return NaN;
  }
}

function format(n: number): string {
  if (!Number.isFinite(n)) return 'undefined';
  const rounded = Math.round(n * 1e10) / 1e10;
  if (Math.abs(rounded) >= 1e12) return rounded.toExponential(6);
  return String(rounded);
}

export type Evaluation = { ok: true; text: string } | { ok: false; error: string } | null;

/**
 * Evaluate the expression, multiplication and division first.
 * Returns null while the expression is not yet complete (no operator, or it
 * ends with an operator).
 */
export function evaluate(tokens: Token[]): Evaluation {
  const trimmed = tokens.slice();
  while (trimmed.length && isOperator(trimmed[trimmed.length - 1])) trimmed.pop();

  // collapse into numbers and operators, a run of digits being one number
  const groups = groupTokens(trimmed);
  if (groups.length < 3) return null;

  const values: number[] = [];
  const ops: OperatorSymbol[] = [];
  for (const g of groups) {
    if (g.kind === 'number') values.push(numberValue(g.digits));
    else ops.push(g.value);
  }
  if (values.length !== ops.length + 1) return null;

  // × and ÷ pass
  const v2: number[] = [values[0]];
  const o2: OperatorSymbol[] = [];
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i];
    const rhs = values[i + 1];
    if (op === '×' || op === '÷') {
      if (op === '÷' && rhs === 0) return { ok: false, error: 'cannot divide by zero' };
      v2[v2.length - 1] = apply(v2[v2.length - 1], op, rhs);
    } else {
      o2.push(op);
      v2.push(rhs);
    }
  }
  // + and − pass
  let acc = v2[0];
  for (let i = 0; i < o2.length; i += 1) acc = apply(acc, o2[i], v2[i + 1]);
  return { ok: true, text: format(acc) };
}

/** What pressing = on this expression should show. */
export type Pressed =
  | { status: 'ok'; text: string; note?: string }
  | { status: 'error'; error: string }
  | { status: 'incomplete'; note: string };

function withoutTrailingOperators(tokens: Token[]): Token[] {
  const out = tokens.slice();
  while (out.length && isOperator(out[out.length - 1])) out.pop();
  return out;
}

/** one number is a whole answer on its own; longer lists go through evaluate */
function evaluateWhole(tokens: Token[]): Evaluation {
  const groups = groupTokens(tokens);
  if (groups.length === 1 && groups[0].kind === 'number') {
    return { ok: true, text: format(numberValue(groups[0].digits)) };
  }
  return evaluate(tokens);
}

/**
 * Work out what = should do, which is not the same as what the running answer
 * shows. The running answer appears as soon as the expression is whole; = has
 * to answer every time it is pressed, including when the last operator is still
 * being read and when the sum is unfinished. For an unfinished sum it works out
 * the part that is complete and says what is still missing.
 */
export function pressEquals(tokens: Token[]): Pressed {
  if (tokens.length === 0) {
    return { status: 'incomplete', note: 'nothing written yet. Write a sum, then press =' };
  }

  const last = tokens[tokens.length - 1];
  const trailing = isOperator(last) ? last.value : null;
  const complete = trailing ? withoutTrailingOperators(tokens) : tokens.slice();

  if (complete.length === 0) {
    return { status: 'incomplete', note: 'an operator needs a number before it' };
  }

  const outcome = evaluateWhole(complete);
  if (outcome === null) {
    return { status: 'incomplete', note: 'a sum needs a number, an operator, then another number' };
  }
  if (!outcome.ok) {
    return { status: 'error', error: outcome.error };
  }
  return trailing
    ? { status: 'ok', text: outcome.text, note: `so far; waiting for the number after ${trailing}` }
    : { status: 'ok', text: outcome.text };
}

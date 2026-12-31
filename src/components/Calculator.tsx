'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CameraPanel from './CameraPanel';
import Guide from './Guide';
import { pathLength, recognize, type Candidate, type Point, type Recognition } from '../lib/recognizer';
import { OperatorBuffer, OPERATOR_CONTINUE_MS, type FeedResult } from '../lib/operatorBuffer';
import { DIGIT_CONTINUE_MS, decideDigitContinuation, decideHeldDigit } from '../lib/digitMerge';
import type { OperatorCandidate } from '../lib/operators';
import {
  backspace,
  evaluate,
  expectedInput,
  expressionText,
  groupTokens,
  isOperator,
  nextId,
  numberValue,
  pressEquals,
  type OperatorSymbol,
  type Pressed,
  type Token,
} from '../lib/expr';

const MAX_TOKENS = 21;
/** below this many css px a stroke is hand tremor, not a digit */
const MIN_DIGIT_STROKE = 20;

export default function Calculator() {
  const [tokens, setTokens] = useState<Token[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [preview, setPreview] = useState<Float32Array | null>(null);
  const [opPending, setOpPending] = useState(0);
  const [flash, setFlash] = useState(false);
  /** what = worked out, shown until the expression changes again */
  const [worked, setWorked] = useState<(Pressed & { seq: number }) | null>(null);
  const workedRef = useRef<(Pressed & { seq: number }) | null>(null);
  const tokensRef = useRef<Token[]>([]);
  const opBufferRef = useRef<OperatorBuffer | null>(null);
  if (!opBufferRef.current) opBufferRef.current = new OperatorBuffer();
  const opBuffer: OperatorBuffer = opBufferRef.current;
  const opTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * The digit just written, still open for a second stroke. People lift the pen
   * inside a digit, so a stroke that lands on this ink is the rest of it rather
   * than the next digit. Null once the digit is closed by an operator, a
   * correction, a backspace or a long pause.
   */
  const glyphRef = useRef<{ strokes: Point[][]; tokenId: string; at: number } | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewRef = useRef<HTMLCanvasElement | null>(null);

  /**
   * The ref is the list the recognisers read, and it is written before React
   * re-renders. Strokes can arrive in the same tick as the one before them, and
   * a stale list there is how the digit after an operator used to be swallowed:
   * the page still thought an operator was expected.
   */
  const commitTokens = useCallback((next: Token[]) => {
    const trimmed = next.length > MAX_TOKENS ? next.slice(next.length - MAX_TOKENS) : next;
    tokensRef.current = trimmed;
    setTokens(trimmed);
    // a worked-out answer belongs to the expression it was worked out from
    workedRef.current = null;
    setWorked(null);
  }, []);

  const push = useCallback(
    (token: Token) => {
      commitTokens([...tokensRef.current, token]);
      if (token.uncertain) setEditing(token.id);
    },
    [commitTokens],
  );

  const addDigit = useCallback(
    (value: number, confidence?: number, alternatives?: Candidate[], uncertain = false, strokes?: Point[][]) => {
      const id = nextId();
      push({ id, kind: 'digit', value, confidence, alternatives, uncertain });
      // a digit that came from ink stays open for the rest of itself
      glyphRef.current = strokes ? { strokes, tokenId: id, at: Date.now() } : null;
    },
    [push],
  );

  /** Replace a digit with the reading of the ink it turned out to be. */
  const replaceDigit = useCallback(
    (id: string, read: Recognition, flag: boolean) => {
      const unsure = flag || read.uncertain;
      commitTokens(
        tokensRef.current.map((t) =>
          t.id === id && t.kind === 'digit'
            ? { ...t, value: read.digit, confidence: read.confidence, alternatives: read.alternatives, uncertain: unsure }
            : t,
        ),
      );
      setEditing(unsure ? id : null);
    },
    [commitTokens],
  );

  const addOperator = useCallback(
    (value: OperatorSymbol, confidence?: number, alternatives?: OperatorCandidate[], uncertain = false): string => {
      const prev = tokensRef.current;
      const last = prev[prev.length - 1];
      const token: Token = { id: nextId(), kind: 'operator', value, confidence, alternatives, uncertain };
      // an operator closes the digit before it: no stroke of it can follow
      glyphRef.current = null;
      // pressing a second operator replaces the one that is already there
      commitTokens([...(last && isOperator(last) ? prev.slice(0, -1) : prev), token]);
      return token.id;
    },
    [commitTokens],
  );

  /**
   * Act on a decision from the operator buffer: add the operator it read, let a
   * stroke it rejected be read as a digit, and keep the wait for a follow-up
   * stroke alive only while strokes are still held.
   */
  const applyFeedRef = useRef<(r: FeedResult) => void>(() => {});
  const applyFeed = useCallback(
    (r: FeedResult) => {
      if (r.operator) {
        const id = addOperator(r.operator.op, r.operator.confidence, r.operator.alternatives, r.operator.uncertain);
        if (r.operator.uncertain) setEditing(id);
      }
      if (r.orphan) {
        const read = recognize(r.orphan);
        setPreview(read.features);
        addDigit(read.digit, read.confidence, read.alternatives, read.uncertain, [r.orphan]);
      }
      setOpPending(r.pending);
      if (opTimer.current) clearTimeout(opTimer.current);
      opTimer.current = r.pending
        ? setTimeout(() => {
            opTimer.current = null;
            applyFeedRef.current(opBuffer.flush());
          }, OPERATOR_CONTINUE_MS)
        : null;
    },
    [addDigit, addOperator, opBuffer],
  );
  applyFeedRef.current = applyFeed;

  /**
   * An operator can take several strokes, and the digit after it arrives just as
   * fast as the operator's own second stroke, so the buffer decides by shape
   * whether this stroke belongs to the operator. If it does not, the operator is
   * finished and this stroke is read as the next digit, with no pause anywhere.
   */
  const handleStroke = useCallback(
    (points: Point[]) => {
      const long = pathLength(points) >= MIN_DIGIT_STROKE;

      // Is this stroke the rest of the digit just written? It has to be checked
      // before the operator reader, because the second half of a 4 or a 5 is a
      // straight line that would otherwise be taken for a minus. Ink drawn over
      // the digit is the answer; ink written beside it is the next digit.
      const open = glyphRef.current;
      if (open && long && opBuffer.pending === 0 && Date.now() - open.at <= DIGIT_CONTINUE_MS) {
        const decision = decideDigitContinuation(open.strokes, points);
        if (decision.merge && decision.reading) {
          glyphRef.current = { strokes: [...open.strokes, points], tokenId: open.tokenId, at: Date.now() };
          setPreview(decision.reading.features);
          replaceDigit(open.tokenId, decision.reading, decision.flag);
          return;
        }
        // the stroke is not part of that digit, so the digit is finished
        glyphRef.current = null;
      }

      // A two-stroke digit written after another digit meets the operator reader
      // first, because an operator is what is expected there. Its first stroke is
      // held as a possible minus or crossbar. If this stroke lands on that held
      // ink and the two together are a digit rather than an operator, they are
      // that digit.
      if (expectedInput(tokensRef.current) === 'operator' && opBuffer.pending > 0 && long) {
        const decision = decideHeldDigit(opBuffer.held(), points);
        if (decision.merge && decision.reading) {
          const strokes = [...opBuffer.held(), points];
          opBuffer.clear();
          setOpPending(0);
          if (opTimer.current) {
            clearTimeout(opTimer.current);
            opTimer.current = null;
          }
          setPreview(decision.reading.features);
          addDigit(
            decision.reading.digit,
            decision.reading.confidence,
            decision.reading.alternatives,
            decision.flag || decision.reading.uncertain,
            strokes,
          );
          return;
        }
      }

      if (expectedInput(tokensRef.current) === 'operator') {
        const result = opBuffer.feed(points);
        applyFeedRef.current(result);
        if (result.consumed) return;
      }
      if (!long) return;
      const read = recognize(points);
      setPreview(read.features);
      addDigit(read.digit, read.confidence, read.alternatives, read.uncertain, [points]);
    },
    [addDigit, opBuffer, replaceDigit],
  );

  /** a tapped key comes after whatever was already written in the air */
  const flushPending = useCallback(() => {
    if (opBuffer.pending > 0) applyFeedRef.current(opBuffer.flush());
  }, [opBuffer]);

  const removeLast = useCallback(() => {
    // one written digit comes off at a time, so a multi-digit number keeps the
    // digits before it instead of vanishing whole
    glyphRef.current = null;
    commitTokens(backspace(tokensRef.current));
    setEditing(null);
  }, [commitTokens]);

  const clearAll = useCallback(() => {
    glyphRef.current = null;
    commitTokens([]);
    setPreview(null);
    setEditing(null);
    opBuffer.clear();
    setOpPending(0);
    if (opTimer.current) clearTimeout(opTimer.current);
  }, [commitTokens, opBuffer]);

  const evaluateNow = useCallback(() => {
    // an operator drawn a moment ago may still be held by the buffer: it is part
    // of the sum the user just wrote, so = takes it before working anything out
    flushPending();
    const next = { ...pressEquals(tokensRef.current), seq: (workedRef.current?.seq ?? 0) + 1 };
    workedRef.current = next;
    setWorked(next);
    setFlash(true);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(false), 700);
  }, [flushPending]);

  // keyboard entry, so the demo works with the camera off
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key;
      if (/^[0-9]$/.test(key)) {
        event.preventDefault();
        addDigit(Number(key));
      } else if (key === '+') {
        event.preventDefault();
        addOperator('+');
      } else if (key === '-') {
        event.preventDefault();
        addOperator('−');
      } else if (key === '*' || key === 'x' || key === 'X') {
        event.preventDefault();
        addOperator('×');
      } else if (key === '/') {
        event.preventDefault();
        addOperator('÷');
      } else if (key === 'Enter' || key === '=') {
        event.preventDefault();
        evaluateNow();
      } else if (key === 'Backspace') {
        event.preventDefault();
        removeLast();
      } else if (key === 'Escape' || key === 'c' || key === 'C') {
        clearAll();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [addDigit, addOperator, clearAll, evaluateNow, removeLast]);

  useEffect(
    () => () => {
      if (opTimer.current) clearTimeout(opTimer.current);
      if (flashTimer.current) clearTimeout(flashTimer.current);
    },
    [],
  );

  // paint the 28x28 image the model was given
  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(28, 28);
    for (let i = 0; i < 28 * 28; i += 1) {
      const v = preview ? Math.round(255 - preview[i] * 236) : 255;
      image.data[i * 4] = v;
      image.data[i * 4 + 1] = v;
      image.data[i * 4 + 2] = v;
      image.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  }, [preview]);

  const result = useMemo(() => evaluate(tokens), [tokens]);
  const expecting = expectedInput(tokens);
  const editingToken = tokens.find((t) => t.id === editing) ?? null;

  const alternatives: { value: string; confidence: number }[] = useMemo(() => {
    if (!editingToken) return [];
    if (editingToken.kind === 'digit') {
      const list = editingToken.alternatives ?? [];
      return list.map((a) => ({ value: String(a.digit), confidence: a.confidence }));
    }
    const list = editingToken.alternatives ?? [];
    return list.map((a) => ({ value: a.op, confidence: a.confidence }));
  }, [editingToken]);

  const chooseAlternative = (value: string) => {
    if (!editingToken) return;
    // a corrected digit is settled: no stroke joins it afterwards
    glyphRef.current = null;
    commitTokens(
      tokensRef.current.map((t) => {
        if (t.id !== editingToken.id) return t;
        if (t.kind === 'digit') {
          const alt = t.alternatives?.find((a) => String(a.digit) === value);
          return { ...t, value: Number(value), confidence: alt?.confidence ?? 1, uncertain: false };
        }
        const alt = t.alternatives?.find((a) => a.op === value);
        return { ...t, value: value as OperatorSymbol, confidence: alt?.confidence ?? 1, uncertain: false };
      }),
    );
    setEditing(null);
  };

  // A small scriptable surface so the recognition path can be exercised without
  // a camera: append ?harness=1 to the URL and drive window.__airwrite.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!new URLSearchParams(window.location.search).has('harness')) return;
    const api = {
      stroke: (points: Point[]) => handleStroke(points),
      digit: (value: number) => addDigit(value),
      operator: (op: OperatorSymbol) => addOperator(op),
      commitOperator: () => applyFeed(opBuffer.flush()),
      equals: () => evaluateNow(),
      clear: () => clearAll(),
      backspace: () => removeLast(),
      state: () => ({
        tokens: tokensRef.current.map((t) => ({
          kind: t.kind,
          value: t.value,
          confidence: t.confidence,
          uncertain: Boolean(t.uncertain),
        })),
        text: expressionText(tokensRef.current),
        expecting: expectedInput(tokensRef.current),
        pending: opBuffer.pending,
        glyph: glyphRef.current ? glyphRef.current.strokes.length : 0,
        result: evaluate(tokensRef.current),
        worked: workedRef.current,
      }),
    };
    const host = window as unknown as { __airwrite?: typeof api };
    host.__airwrite = api;
    return () => {
      delete host.__airwrite;
    };
  }, [addDigit, addOperator, applyFeed, clearAll, evaluateNow, handleStroke, opBuffer, removeLast]);

  const tokenButton = (t: Token) => (
    <button
      key={t.id}
      className={[
        'token',
        t.kind === 'operator' ? 'token--op' : '',
        t.uncertain ? 'token--unsure' : '',
        editing === t.id ? 'token--editing' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={() => setEditing(editing === t.id ? null : t.id)}
      title={t.confidence !== undefined ? `${Math.round(t.confidence * 100)}% sure, tap to correct` : 'tap to correct'}
    >
      {t.value}
    </button>
  );

  return (
    <main className="sheet">
      <header className="masthead">
        <div className="brand">
          <h1 className="brand__title">
            Air<em>Write</em>
          </h1>
          <p className="brand__kicker">
            Write a sum in the air and the answer appears. Digits and operators are both drawn with your fingertip; the
            camera feed never leaves this tab.
          </p>
        </div>
        <ul className="specs">
          <li>
            <b>21</b> hand landmarks
          </li>
          <li>
            <b>784→256→128→10</b> net, on device
          </li>
          <li>
            <b>0</b> bytes uploaded
          </li>
        </ul>
      </header>

      <Guide />

      <section className="stage">
        <div className="stage__camera">
          <CameraPanel onStroke={handleStroke} expecting={expecting} />
          <p className="stage__caption">Live · processed on this device · no server</p>
          <ol className="steps">
            <li>
              <span>01</span>Pinch thumb and index to put the pen down
            </li>
            <li>
              <span>02</span>Write a digit in the air, then let go
            </li>
            <li>
              <span>03</span>Draw the operator, then the next digit
            </li>
          </ol>
        </div>

        <aside className="readout">
          <div className="readout__head">
            <h2 className="readout__label">Expression</h2>
            <span className={`readout__expect ${expecting === 'operator' ? 'readout__expect--op' : ''}`}>
              {expecting === 'operator' ? 'write another digit, or an operator' : 'write a digit in the air'}
              {opPending > 0 ? ` · reading ${opPending} stroke${opPending > 1 ? 's' : ''}` : ''}
            </span>
          </div>

          <div className="expression">
            {tokens.length === 0 && <span className="expression__empty">nothing written yet</span>}
            {groupTokens(tokens).map((group) =>
              group.kind === 'number' ? (
                // digits written one after another are one number, so they sit
                // together as one; each digit stays tappable for a correction
                <span key={group.digits[0].id} className="number" aria-label={`number ${numberValue(group.digits)}`}>
                  {group.digits.map(tokenButton)}
                </span>
              ) : (
                tokenButton(group)
              ),
            )}
          </div>

          {editingToken && alternatives.length > 1 && (
            <div className="fix">
              <span className="fix__label">read it right?</span>
              {alternatives.map((a) => (
                <button
                  key={a.value}
                  className={`fix__option ${String(editingToken.value) === a.value ? 'fix__option--current' : ''}`}
                  onClick={() => chooseAlternative(a.value)}
                >
                  {a.value}
                  <span>{Math.round(a.confidence * 100)}%</span>
                </button>
              ))}
              <button className="fix__keep" onClick={() => setEditing(null)}>
                keep
              </button>
            </div>
          )}

          <div className={`answer ${flash ? 'answer--flash' : ''} ${worked ? 'answer--worked' : ''}`}>
            <span className="answer__eq">=</span>
            {worked ? (
              <>
                {worked.status === 'ok' && (
                  <span key={worked.seq} className="answer__value">
                    {worked.text}
                  </span>
                )}
                {worked.status === 'error' && <span className="answer__error">{worked.error}</span>}
                {worked.status === 'incomplete' && <span className="answer__hint">{worked.note}</span>}
                {worked.status === 'ok' &&
                  (worked.note ? (
                    <span className="answer__note">{worked.note}</span>
                  ) : (
                    <span className="answer__stamp">worked out</span>
                  ))}
              </>
            ) : (
              <>
                {result === null && <span className="answer__idle">waiting for a whole sum</span>}
                {result && result.ok && <span className="answer__value">{result.text}</span>}
                {result && !result.ok && <span className="answer__error">{result.error}</span>}
              </>
            )}
          </div>

          <div className="legend">
            <p className="legend__label">Operators, also in the air</p>
            <ul>
              <li className={expecting === 'operator' ? 'is-live' : ''}>
                <b>−</b>
                <span>one straight line</span>
              </li>
              <li className={expecting === 'operator' ? 'is-live' : ''}>
                <b>+</b>
                <span>a line crossed by another, or one stroke</span>
              </li>
              <li className={expecting === 'operator' ? 'is-live' : ''}>
                <b>×</b>
                <span>one diagonal, or two that cross</span>
              </li>
              <li className={expecting === 'operator' ? 'is-live' : ''}>
                <b>÷</b>
                <span>a line with a mark each side</span>
              </li>
            </ul>
          </div>

          <div className="readout__foot">
            <div className="preview">
              <span className="preview__label">model input</span>
              <canvas ref={previewRef} width={28} height={28} className="preview__canvas" />
            </div>
            <p className="readout__note">
              Digits come from a small network trained on MNIST; operators are read from the shape of the stroke. If a
              reading looks wrong, tap it and pick the right one.
            </p>
          </div>

          <div className="keypad">
            <div className="keypad__head">
              <h2>Keypad</h2>
              <p>the fallback, for when the camera is off</p>
            </div>
            <div className="keypad__ops">
              {(['÷', '×', '−', '+'] as OperatorSymbol[]).map((op) => (
                <button
                  key={op}
                  className="key key--op"
                  onClick={() => {
                    flushPending();
                    addOperator(op);
                  }}
                >
                  {op}
                </button>
              ))}
            </div>
            <div className="keypad__digits">
              {[7, 8, 9, 4, 5, 6, 1, 2, 3].map((d) => (
                <button
                  key={d}
                  className="key"
                  onClick={() => {
                    flushPending();
                    glyphRef.current = null;
                    addDigit(d);
                  }}
                >
                  {d}
                </button>
              ))}
              <button className="key key--soft" onClick={clearAll}>
                C
              </button>
              <button
                className="key"
                onClick={() => {
                  flushPending();
                  glyphRef.current = null;
                  addDigit(0);
                }}
              >
                0
              </button>
              <button className="key key--soft" onClick={removeLast} aria-label="backspace">
                ⌫
              </button>
            </div>
            <button className="key key--eq" onClick={evaluateNow}>
              =
            </button>
          </div>
        </aside>
      </section>

      <footer className="colophon">
        <span>Next.js · TypeScript · MediaPipe hands · int8 net in plain TS</span>
        <span>MIT</span>
      </footer>
    </main>
  );
}

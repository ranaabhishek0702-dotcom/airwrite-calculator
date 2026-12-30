'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CameraPanel from './CameraPanel';
import { recognize, type Candidate, type Point } from '../lib/recognizer';
import { classifyOperator, describeStroke, type OperatorCandidate } from '../lib/operators';
import {
  evaluate,
  expectedInput,
  isOperator,
  nextId,
  type OperatorSymbol,
  type Token,
} from '../lib/expr';

const MAX_TOKENS = 21;
// how long to keep collecting strokes for one operator before reading it:
// a + or an x drawn as two strokes needs room for a pause between them
const OPERATOR_WAIT_MS = 1600;
/** buffered strokes that score at least this on their own are a finished operator */
const OPERATOR_IS_CLEAR = 0.7;

export default function Calculator() {
  const [tokens, setTokens] = useState<Token[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [preview, setPreview] = useState<Float32Array | null>(null);
  const [opPending, setOpPending] = useState(0);
  const [flash, setFlash] = useState(false);
  const tokensRef = useRef<Token[]>([]);
  const opBuffer = useRef<Point[][]>([]);
  const opTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewRef = useRef<HTMLCanvasElement | null>(null);

  tokensRef.current = tokens;

  const push = useCallback((token: Token) => {
    setTokens((prev) => {
      const next = [...prev, token];
      return next.length > MAX_TOKENS ? next.slice(next.length - MAX_TOKENS) : next;
    });
    if (token.uncertain) setEditing(token.id);
  }, []);

  const addDigit = useCallback(
    (value: number, confidence?: number, alternatives?: Candidate[], uncertain = false) => {
      push({ id: nextId(), kind: 'digit', value, confidence, alternatives, uncertain });
    },
    [push],
  );

  const addOperator = useCallback(
    (value: OperatorSymbol, confidence?: number, alternatives?: OperatorCandidate[], uncertain = false) => {
      setTokens((prev) => {
        const last = prev[prev.length - 1];
        const token: Token = { id: nextId(), kind: 'operator', value, confidence, alternatives, uncertain };
        // pressing a second operator replaces the one that is already there
        const base = last && isOperator(last) ? prev.slice(0, -1) : prev;
        return [...base, token];
      });
    },
    [],
  );

  const commitOperator = useCallback(() => {
    const strokes = opBuffer.current;
    opBuffer.current = [];
    setOpPending(0);
    if (strokes.length === 0) return;
    const guess = classifyOperator(strokes);
    if (!guess) return;
    addOperator(guess.op, guess.confidence, guess.alternatives, guess.uncertain);
  }, [addOperator]);

  const restartOpTimer = useCallback(() => {
    if (opTimer.current) clearTimeout(opTimer.current);
    opTimer.current = setTimeout(commitOperator, OPERATOR_WAIT_MS);
  }, [commitOperator]);

  /**
   * An operator can take several strokes (a + is a line and a bar), so strokes
   * are collected until they stop arriving. But a person writes the next digit
   * long before the pause is over, and that digit must not be swallowed into
   * the operator. So: if the new stroke cannot be part of what is buffered and
   * what is buffered already reads as an operator, the operator is finished and
   * this stroke is the next digit.
   */
  const canExtendOperator = (buffered: Point[][], points: Point[]) => {
    // only a lone horizontal can grow: it is the first stroke of both + and ÷
    if (buffered.length !== 1) return false;
    const bar = describeStroke(buffered[0]);
    if (Math.abs(bar.angle) > 25 || bar.straightness <= 0.8) return false;
    const mark = describeStroke(points);
    if (mark.length === 0 || mark.points.length < 2) return false;
    const barLeft = Math.min(bar.start.x, bar.end.x);
    const barRight = Math.max(bar.start.x, bar.end.x);
    const markLeft = Math.min(mark.start.x, mark.end.x);
    const markRight = Math.max(mark.start.x, mark.end.x);
    if (barRight < markLeft || barLeft > markRight) return false; // it is off to the side
    const isCrossingBar = Math.abs(mark.angle) >= 55 && mark.straightness > 0.85;
    const isShortMark = mark.chord < bar.length * 0.35 && Math.abs(mark.center.y - bar.center.y) > bar.length * 0.1;
    return isCrossingBar || isShortMark;
  };

  const handleStroke = useCallback(
    (points: Point[]) => {
      if (expectedInput(tokensRef.current) === 'operator') {
        const buffered = opBuffer.current;
        if (buffered.length > 0 && !canExtendOperator(buffered, points)) {
          const asIs = classifyOperator(buffered);
          if (asIs && asIs.confidence >= OPERATOR_IS_CLEAR) {
            if (opTimer.current) clearTimeout(opTimer.current);
            commitOperator();
          } else {
            opBuffer.current = [...buffered, points].slice(-3);
            setOpPending(opBuffer.current.length);
            restartOpTimer();
            return;
          }
        } else {
          opBuffer.current = [...buffered, points].slice(-3);
          setOpPending(opBuffer.current.length);
          restartOpTimer();
          return;
        }
      }
      if (opBuffer.current.length) {
        if (opTimer.current) clearTimeout(opTimer.current);
        commitOperator();
      }
      const result = recognize(points);
      setPreview(result.features);
      addDigit(result.digit, result.confidence, result.alternatives, result.uncertain);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [addDigit, commitOperator, restartOpTimer],
  );

  const removeLast = useCallback(() => {
    setTokens((prev) => prev.slice(0, -1));
    setEditing(null);
  }, []);

  const clearAll = useCallback(() => {
    setTokens([]);
    setPreview(null);
    setEditing(null);
    opBuffer.current = [];
    setOpPending(0);
    if (opTimer.current) clearTimeout(opTimer.current);
  }, []);

  const evaluateNow = useCallback(() => {
    setFlash(true);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(false), 700);
  }, []);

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
    setTokens((prev) =>
      prev.map((t) => {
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
      commitOperator: () => commitOperator(),
      clear: () => clearAll(),
      state: () => ({
        tokens: tokensRef.current.map((t) => ({
          kind: t.kind,
          value: t.value,
          confidence: t.confidence,
          uncertain: Boolean(t.uncertain),
        })),
        expecting: expectedInput(tokensRef.current),
        pending: opBuffer.current.length,
        result: evaluate(tokensRef.current),
      }),
    };
    const host = window as unknown as { __airwrite?: typeof api };
    host.__airwrite = api;
    return () => {
      delete host.__airwrite;
    };
  }, [addDigit, addOperator, clearAll, commitOperator, handleStroke]);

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
              {expecting === 'operator' ? 'draw an operator in the air' : 'write a digit in the air'}
              {opPending > 0 ? ` · reading ${opPending} stroke${opPending > 1 ? 's' : ''}` : ''}
            </span>
          </div>

          <div className="expression">
            {tokens.length === 0 && <span className="expression__empty">nothing written yet</span>}
            {tokens.map((t) => (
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
                title={
                  t.confidence !== undefined
                    ? `${Math.round(t.confidence * 100)}% sure, tap to correct`
                    : 'tap to correct'
                }
              >
                {t.value}
              </button>
            ))}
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

          <div className={`answer ${flash ? 'answer--flash' : ''}`}>
            <span className="answer__eq">=</span>
            {result === null && <span className="answer__idle">waiting for a whole sum</span>}
            {result && result.ok && <span className="answer__value">{result.text}</span>}
            {result && !result.ok && <span className="answer__error">{result.error}</span>}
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
                <span>two lines that cross</span>
              </li>
              <li className={expecting === 'operator' ? 'is-live' : ''}>
                <b>×</b>
                <span>two crossing diagonals</span>
              </li>
              <li className={expecting === 'operator' ? 'is-live' : ''}>
                <b>÷</b>
                <span>a line, a mark above and below</span>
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
                <button key={op} className="key key--op" onClick={() => addOperator(op)}>
                  {op}
                </button>
              ))}
            </div>
            <div className="keypad__digits">
              {[7, 8, 9, 4, 5, 6, 1, 2, 3].map((d) => (
                <button key={d} className="key" onClick={() => addDigit(d)}>
                  {d}
                </button>
              ))}
              <button className="key key--soft" onClick={clearAll}>
                C
              </button>
              <button className="key" onClick={() => addDigit(0)}>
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

'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CameraPanel from './CameraPanel';
import { recognize, type Candidate, type Point } from '../lib/recognizer';
import { classifyOperator, type OperatorCandidate } from '../lib/operators';
import {
  evaluate,
  expectedInput,
  isOperator,
  nextId,
  type OperatorSymbol,
  type Token,
} from '../lib/expr';

const MAX_TOKENS = 21;
const OPERATOR_WAIT_MS = 900;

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

  const handleStroke = useCallback(
    (points: Point[]) => {
      if (expectedInput(tokensRef.current) === 'operator') {
        opBuffer.current = [...opBuffer.current, points].slice(-3);
        setOpPending(opBuffer.current.length);
        if (opTimer.current) clearTimeout(opTimer.current);
        opTimer.current = setTimeout(commitOperator, OPERATOR_WAIT_MS);
        return;
      }
      if (opBuffer.current.length) {
        if (opTimer.current) clearTimeout(opTimer.current);
        commitOperator();
      }
      const result = recognize(points);
      setPreview(result.features);
      addDigit(result.digit, result.confidence, result.alternatives, result.uncertain);
    },
    [addDigit, commitOperator],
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
      const v = preview ? Math.round(preview[i] * 255) : 0;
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

  return (
    <main className="app">
      <header className="head">
        <div>
          <h1 className="head__title">
            Air<span>Write</span>
          </h1>
          <p className="head__sub">
            Write the digits in the air, pick the operator, and the sum is worked out in the browser. No server, no
            upload — the camera feed never leaves this tab.
          </p>
        </div>
        <div className="head__tags">
          <span className="tag">on-device</span>
          <span className="tag">MediaPipe hands</span>
          <span className="tag">MNIST net in the browser</span>
        </div>
      </header>

      <div className="stage">
        <CameraPanel onStroke={handleStroke} expecting={expecting} />

        <section className="panel">
          <div className="panel__head">
            <span className="panel__label">expression</span>
            <span className="panel__expect">
              {expecting === 'operator' ? 'next: an operator' : 'next: a digit'}
              {opPending > 0 ? ` · reading ${opPending} stroke${opPending > 1 ? 's' : ''}…` : ''}
            </span>
          </div>

          <div className="expression">
            {tokens.length === 0 && <span className="expression__empty">write a digit to begin</span>}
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
                    ? `${Math.round(t.confidence * 100)}% sure — tap to correct`
                    : 'tap to correct'
                }
              >
                {t.kind === 'digit' ? t.value : t.value}
              </button>
            ))}
          </div>

          {editingToken && alternatives.length > 1 && (
            <div className="fix">
              <span className="fix__label">did it read that right?</span>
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
            {result === null && <span className="answer__idle">waiting for a full sum</span>}
            {result && result.ok && <span className="answer__value">{result.text}</span>}
            {result && !result.ok && <span className="answer__error">{result.error}</span>}
          </div>

          <div className="keys">
            <div className="keys__ops">
              {(['÷', '×', '−', '+'] as OperatorSymbol[]).map((op) => (
                <button key={op} className="key key--op" onClick={() => addOperator(op)}>
                  {op}
                </button>
              ))}
            </div>
            <div className="keys__pad">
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

          <div className="panel__foot">
            <div className="preview">
              <span className="preview__label">model input</span>
              <canvas ref={previewRef} width={28} height={28} className="preview__canvas" />
            </div>
            <p className="panel__note">
              Digits come from a small neural network trained on MNIST; operators are read from the shape of the
              stroke. If a reading looks wrong, tap it and pick the right one. Keys and the keypad work too.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}

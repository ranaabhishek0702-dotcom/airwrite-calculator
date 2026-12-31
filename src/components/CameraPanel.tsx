'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { HandLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { Point } from '../lib/recognizer';
import { createHandLandmarker, HAND_CONNECTIONS, pinchRatio } from '../lib/handTracking';

type Props = {
  onStroke: (points: Point[]) => void;
  /** what the next stroke is expected to be, for the hint text */
  expecting: 'digit' | 'operator';
};

type Status = 'off' | 'starting' | 'live' | 'error';

const PINCH_DOWN = 0.45;
const PINCH_UP = 0.62;
// css px of travel before a pinch counts as a stroke. Kept low so the two short
// marks of a divide reach the reader; a stroke too small to be a digit is
// dropped in the calculator instead.
const MIN_STROKE = 12;
const FADE_MS = 900;

export default function CameraPanel({ onStroke, expecting }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const landmarkerRef = useRef<HandLandmarker | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const drawingRef = useRef(false);
  const strokeRef = useRef<Point[]>([]);
  const smoothRef = useRef<Point | null>(null);
  const finishedRef = useRef<{ points: Point[]; at: number }[]>([]);
  const lastVideoTimeRef = useRef(-1);
  const onStrokeRef = useRef(onStroke);
  const [status, setStatus] = useState<Status>('off');
  const [error, setError] = useState('');
  const [handSeen, setHandSeen] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [strokeCount, setStrokeCount] = useState(0);

  onStrokeRef.current = onStroke;

  const stop = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    landmarkerRef.current?.close();
    landmarkerRef.current = null;
    setStatus('off');
    setHandSeen(false);
    setDrawing(false);
  }, []);

  useEffect(() => stop, [stop]);

  const start = useCallback(async () => {
    setStatus('starting');
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play();
      const landmarker = await createHandLandmarker();
      landmarkerRef.current = landmarker;
      setStatus('live');

      const tick = () => {
        rafRef.current = requestAnimationFrame(tick);
        const v = videoRef.current;
        const lm = landmarkerRef.current;
        if (!v || !lm || v.readyState < 2) return;

        let landmarks: NormalizedLandmark[] | null = null;
        if (v.currentTime !== lastVideoTimeRef.current) {
          lastVideoTimeRef.current = v.currentTime;
          const result = lm.detectForVideo(v, performance.now());
          landmarks = result.landmarks?.[0] ?? null;
        }
        render(landmarks);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(
        message.includes('Permission') || message.includes('NotAllowed')
          ? 'Camera permission was blocked. Allow camera access for this site, then try again.'
          : `Could not start the camera: ${message}`,
      );
      setStatus('error');
    }
  }, []);

  const render = (landmarks: NormalizedLandmark[] | null) => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    const scale = Math.max(rect.width / vw, rect.height / vh); // object-fit: cover
    const ox = (rect.width - vw * scale) / 2;
    const oy = (rect.height - vh * scale) / 2;
    const toCanvas = (p: { x: number; y: number }): Point => ({
      x: ox + (1 - p.x) * vw * scale, // mirrored, like a selfie
      y: oy + p.y * vh * scale,
    });

    // the strokes that just ended fade out, so an operator's two strokes stay visible
    const now = performance.now();
    finishedRef.current = finishedRef.current.filter((f) => now - f.at < FADE_MS);
    for (const f of finishedRef.current) {
      const alpha = 1 - (now - f.at) / FADE_MS;
      paintStroke(ctx, f.points, alpha * 0.5);
    }

    if (landmarks) {
      if (!handSeen) setHandSeen(true);
      ctx.strokeStyle = 'rgba(23, 21, 15, 0.18)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        const p1 = toCanvas(landmarks[a]);
        const p2 = toCanvas(landmarks[b]);
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
      }
      ctx.stroke();
      ctx.fillStyle = 'rgba(23, 21, 15, 0.28)';
      for (const lm of landmarks) {
        const p = toCanvas(lm);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
        ctx.fill();
      }

      const tip = toCanvas(landmarks[8]);
      const ratio = pinchRatio(landmarks);

      if (!drawingRef.current && ratio < PINCH_DOWN) {
        drawingRef.current = true;
        strokeRef.current = [tip];
        smoothRef.current = tip;
        setDrawing(true);
      } else if (drawingRef.current && ratio > PINCH_UP) {
        drawingRef.current = false;
        setDrawing(false);
        const points = strokeRef.current;
        strokeRef.current = [];
        smoothRef.current = null;
        let length = 0;
        for (let i = 1; i < points.length; i += 1) {
          length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
        }
        if (length > MIN_STROKE && points.length >= 3) {
          finishedRef.current.push({ points, at: performance.now() });
          setStrokeCount((c) => c + 1);
          onStrokeRef.current(points);
        }
      }

      if (drawingRef.current) {
        const smooth = smoothRef.current ?? tip;
        // exponential smoothing keeps the line calm without adding lag you can feel
        const next = { x: smooth.x + (tip.x - smooth.x) * 0.55, y: smooth.y + (tip.y - smooth.y) * 0.55 };
        smoothRef.current = next;
        const last = strokeRef.current[strokeRef.current.length - 1];
        if (!last || Math.hypot(next.x - last.x, next.y - last.y) > 1.2) strokeRef.current.push(next);
      }

      if (strokeRef.current.length > 1) paintStroke(ctx, strokeRef.current, 1);

      // fingertip cursor
      const active = drawingRef.current;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, active ? 7 : 9, 0, Math.PI * 2);
      ctx.fillStyle = active ? 'rgba(23, 21, 15, 0.92)' : 'rgba(23, 21, 15, 0.22)';
      ctx.fill();
      ctx.strokeStyle = active ? '#ad3a22' : 'rgba(23, 21, 15, 0.55)';
      ctx.lineWidth = active ? 2 : 1.25;
      ctx.stroke();
    } else {
      if (handSeen) setHandSeen(false);
      if (drawingRef.current) {
        drawingRef.current = false;
        strokeRef.current = [];
        setDrawing(false);
      }
    }
  };

  const hint =
    status === 'live'
      ? drawing
        ? 'writing…'
        : handSeen
          ? `pinch thumb + index to write ${
              expecting === 'operator' ? 'the next digit, or an operator:  −   +   ×   ÷' : 'a digit'
            }`
          : 'hold one hand in view'
      : status === 'starting'
        ? 'starting camera…'
        : '';

  return (
    <div className="camera">
      <div className="camera__frame">
        <video ref={videoRef} className="camera__video" playsInline muted autoPlay />
        <canvas ref={canvasRef} className="camera__canvas" />
        {status !== 'live' && (
          <div className="camera__cover">
            {status === 'error' ? (
              <>
                <p className="camera__cover-title">Camera unavailable</p>
                <p className="camera__cover-text">{error}</p>
              </>
            ) : (
              <>
                <p className="camera__cover-title">Write in the air</p>
                <p className="camera__cover-text">
                  Pinch your thumb and index finger together to put the pen down, move to draw, let go to lift it.
                  Digits and operators are both drawn in the air.
                </p>
              </>
            )}
            <button className="button button--primary" onClick={start} disabled={status === 'starting'}>
              {status === 'starting' ? 'Starting…' : status === 'error' ? 'Try again' : 'Enable camera'}
            </button>
            <p className="camera__cover-note">Nothing leaves your browser. Video is processed on this device.</p>
          </div>
        )}
        {status === 'live' && (
          <div className="camera__hud">
            <span className={`chip ${handSeen ? 'chip--on' : ''}`}>{handSeen ? 'hand tracked' : 'no hand'}</span>
            <span className={`chip ${drawing ? 'chip--on' : ''}`}>{drawing ? 'pen down' : 'pen up'}</span>
            <span className="chip chip--ghost">{strokeCount} strokes</span>
          </div>
        )}
        {status === 'live' && <div className="camera__hint">{hint}</div>}
      </div>
      {status === 'live' && (
        <button className="camera__stop" onClick={stop}>
          stop camera
        </button>
      )}
    </div>
  );
}

function paintStroke(ctx: CanvasRenderingContext2D, points: Point[], alpha: number) {
  if (points.length < 2) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3.4;
  ctx.strokeStyle = '#17150f';
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length - 1; i += 1) {
    const mid = { x: (points[i].x + points[i + 1].x) / 2, y: (points[i].y + points[i + 1].y) / 2 };
    ctx.quadraticCurveTo(points[i].x, points[i].y, mid.x, mid.y);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  ctx.restore();
}

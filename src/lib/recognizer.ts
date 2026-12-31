/**
 * Digit recogniser: turn a hand-drawn stroke into a 28x28 greyscale image and
 * run it through a small MLP trained on MNIST (see tools/train.py).
 *
 * Everything here is plain TypeScript with no DOM or framework dependency, so
 * the same code runs in the browser and in the node test.
 */
import weightsJson from './weights.json';

export type Point = { x: number; y: number };
export type Candidate = { digit: number; confidence: number };

export type Recognition = {
  digit: number;
  confidence: number;
  alternatives: Candidate[];
  /** true when the model is not sure enough to be trusted without review */
  uncertain: boolean;
  /** the 28x28 image the model actually saw, row-major, 0..1 */
  features: Float32Array;
};

const SIZE = 28;
/** digits are scaled to fit this box inside the 28x28 frame, as MNIST is */
const BOX = 20;
/** half stroke width in 28x28 pixels; matches the thickness of MNIST digits */
const STROKE_HALF = 1.35;

type RawWeights = {
  layers: number[];
  w: { b64: string; scale: number; shape: number[] }[];
  b: number[][];
};

type Layer = { w: Float32Array; b: Float32Array; inDim: number; outDim: number; relu: boolean };

const raw = weightsJson as unknown as RawWeights;
let layers: Layer[] | null = null;

function base64ToBytes(b64: string): Uint8Array {
  const g = globalThis as unknown as {
    atob?: (s: string) => string;
    Buffer?: { from: (s: string, enc: string) => { buffer: ArrayBuffer; byteOffset: number; byteLength: number } };
  };
  if (typeof g.atob === 'function') {
    const bin = g.atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  if (g.Buffer) {
    const buf = g.Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  throw new Error('no base64 decoder available');
}

function getLayers(): Layer[] {
  if (layers) return layers;
  layers = raw.w.map((lw, i) => {
    const q = base64ToBytes(lw.b64);
    const int8 = new Int8Array(q.buffer, q.byteOffset, q.byteLength);
    const w = new Float32Array(int8.length);
    for (let k = 0; k < int8.length; k += 1) w[k] = int8[k] * lw.scale;
    const b = Float32Array.from(raw.b[i]);
    return {
      w,
      b,
      inDim: lw.shape[0],
      outDim: lw.shape[1],
      relu: i < raw.w.length - 1,
    };
  });
  return layers;
}

function forward(input: Float32Array): Float32Array {
  let a = input;
  const ls = getLayers();
  for (let li = 0; li < ls.length; li += 1) {
    const L = ls[li];
    const out = new Float32Array(L.outDim);
    for (let i = 0; i < L.inDim; i += 1) {
      const v = a[i];
      if (v === 0) continue;
      const base = i * L.outDim;
      for (let j = 0; j < L.outDim; j += 1) out[j] += v * L.w[base + j];
    }
    for (let j = 0; j < L.outDim; j += 1) {
      const v = out[j] + L.b[j];
      out[j] = L.relu && v < 0 ? 0 : v;
    }
    a = out;
  }
  return a;
}

function softmax(logits: Float32Array): number[] {
  let max = -Infinity;
  for (let i = 0; i < logits.length; i += 1) if (logits[i] > max) max = logits[i];
  let sum = 0;
  const p: number[] = new Array(logits.length);
  for (let i = 0; i < logits.length; i += 1) {
    p[i] = Math.exp(logits[i] - max);
    sum += p[i];
  }
  for (let i = 0; i < p.length; i += 1) p[i] /= sum;
  return p;
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + t * dx - px;
  const cy = ay + t * dy - py;
  return Math.sqrt(cx * cx + cy * cy);
}

/** Drop points that repeat, so a jittery finger does not add noise. */
export function cleanStroke(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const last = out[out.length - 1];
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < 0.5) continue;
    out.push(p);
  }
  return out;
}

export type Box = { minX: number; minY: number; maxX: number; maxY: number; w: number; h: number };

/** The rectangle the ink fills, for one stroke or for several drawn together. */
export function boxOf(strokes: Point[][]): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of strokes) {
    for (const p of stroke) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0, w: 0, h: 0 };
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}

export function pathLength(points: Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  return total;
}

/**
 * Normalise the stroke (scale to the MNIST box, centre it on its centre of
 * mass) and rasterise it into a 28x28 image.
 */
export function rasterize(rawPoints: Point[]): Float32Array {
  return rasterizeStrokes([rawPoints]);
}

/**
 * The same, for ink that arrived in more than one stroke. Each stroke is drawn
 * as its own polyline: joining them into one path would invent a line between
 * the end of one and the start of the next, and that line is not on the page.
 */
export function rasterizeStrokes(rawStrokes: Point[][]): Float32Array {
  const features = new Float32Array(SIZE * SIZE);
  const strokes = rawStrokes.map(cleanStroke).filter((s) => s.length > 0);
  if (strokes.length === 0) return features;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const points of strokes) {
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  const span = Math.max(maxX - minX, maxY - minY, 1e-6);
  const scale = BOX / span;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const mappedStrokes = strokes.map((points) =>
    points.map((p) => ({ x: (p.x - cx) * scale + SIZE / 2, y: (p.y - cy) * scale + SIZE / 2 })),
  );
  const mapped = mappedStrokes.flat();

  // centre of mass, as MNIST does, but never shift by more than a few pixels
  let mx = 0;
  let my = 0;
  for (const p of mapped) {
    mx += p.x;
    my += p.y;
  }
  mx /= mapped.length;
  my /= mapped.length;
  const shiftX = Math.max(-4, Math.min(4, SIZE / 2 - mx));
  const shiftY = Math.max(-4, Math.min(4, SIZE / 2 - my));
  for (const p of mapped) {
    p.x += shiftX;
    p.y += shiftY;
  }

  const segments: number[] = [];
  const dots: { x: number; y: number }[] = [];
  for (const stroke of mappedStrokes) {
    for (let i = 1; i < stroke.length; i += 1) {
      segments.push(stroke[i - 1].x, stroke[i - 1].y, stroke[i].x, stroke[i].y);
    }
    if (stroke.length === 1) dots.push(stroke[0]);
  }

  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      let best = Infinity;
      for (let s = 0; s < segments.length; s += 4) {
        const d = distanceToSegment(px, py, segments[s], segments[s + 1], segments[s + 2], segments[s + 3]);
        if (d < best) best = d;
      }
      for (const d of dots) {
        const dd = Math.hypot(px - d.x, py - d.y);
        if (dd < best) best = dd;
      }
      const v = STROKE_HALF + 0.5 - best;
      if (v > 0) features[y * SIZE + x] = v > 1 ? 1 : v;
    }
  }
  return features;
}

/** Classify an already-rasterised 28x28 image (used by the tests). */
export function classifyFeatures(features: Float32Array): Recognition {
  const probs = softmax(forward(features));
  const order = probs.map((p, digit) => ({ digit, confidence: p })).sort((a, b) => b.confidence - a.confidence);
  const top = order[0];
  const margin = top.confidence - order[1].confidence;
  return {
    digit: top.digit,
    confidence: top.confidence,
    alternatives: order.slice(0, 4),
    uncertain: top.confidence < 0.6 || margin < 0.15,
    features,
  };
}

export function recognize(points: Point[]): Recognition {
  return classifyFeatures(rasterize(points));
}

/** Recognise ink that arrived in several strokes as one glyph. */
export function recognizeStrokes(strokes: Point[][]): Recognition {
  return classifyFeatures(rasterizeStrokes(strokes));
}

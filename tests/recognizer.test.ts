/**
 * Headless test of the drawing -> digit pipeline.
 *
 * The camera cannot be exercised without a webcam, so this drives the same code
 * the page uses with stroke paths and images instead:
 *   1. digit paths written the way a finger moves in the air,
 *   2. the same paths rotated, scaled and jittered, which is what real air
 *      writing looks like,
 *   3. MNIST test digits redrawn as thin single-width strokes, which measures
 *      accuracy of the model on the kind of ink the camera produces.
 *
 * Run: npm test
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { recognize, classifyFeatures, rasterize, type Point } from '../src/lib/recognizer';

let failures = 0;
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const P = (x: number, y: number): Point => ({ x, y });

function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number, n = 24): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= n; i += 1) {
    const a = from + ((to - from) * i) / n;
    out.push(P(cx + rx * Math.cos(a), cy + ry * Math.sin(a)));
  }
  return out;
}
function line(x1: number, y1: number, x2: number, y2: number, n = 12): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= n; i += 1) out.push(P(x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n));
  return out;
}

// --- 1. Digits written the way a finger moves in the air -------------------
const drawn: { label: number; points: Point[] }[] = [
  { label: 0, points: arc(50, 50, 24, 34, -Math.PI / 2, -Math.PI / 2 - Math.PI * 1.96) },
  { label: 1, points: line(52, 12, 46, 88) },
  { label: 2, points: [...arc(50, 32, 22, 18, Math.PI, Math.PI * 2), ...line(72, 34, 26, 84), ...line(26, 84, 76, 84)] },
  {
    label: 3,
    points: [...arc(50, 30, 18, 16, Math.PI * 1.11, Math.PI * 2.5), ...arc(50, 66, 22, 22, Math.PI * 1.5, Math.PI * 2.89)],
  },
  { label: 4, points: [...line(62, 12, 26, 62), ...line(26, 62, 78, 62), ...line(64, 40, 62, 90)] },
  { label: 5, points: [...line(74, 14, 30, 14), ...line(30, 14, 28, 46), ...arc(50, 64, 22, 20, Math.PI, Math.PI * 0.15)] },
  {
    label: 6,
    points: [...arc(50, 50, 22, 36, -Math.PI / 3, Math.PI / 2 - Math.PI * 1.16), ...arc(50, 68, 18, 18, Math.PI / 2, Math.PI * 2.5)],
  },
  { label: 7, points: [...line(24, 14, 78, 14), ...line(78, 14, 40, 90)] },
  {
    label: 8,
    points: [...arc(50, 28, 17, 15, Math.PI * 0.5, Math.PI * 4.3), ...arc(50, 64, 21, 21, Math.PI * 1.5, Math.PI * 3.6)],
  },
  { label: 9, points: [...arc(50, 32, 20, 18, Math.PI * 0.2, Math.PI * 2.15), ...line(70, 34, 66, 90)] },
];

for (const sample of drawn) {
  const r = recognize(sample.points);
  check(`air-drawn ${sample.label}`, r.digit === sample.label, `-> ${r.digit} (${(r.confidence * 100).toFixed(0)}%)`);
}

// --- 2. The same digits, rotated, rescaled and jittered -------------------
function transform(points: Point[], angle: number, scale: number, dx: number, dy: number, jitter: number): Point[] {
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return points.map((p) => {
    const x = (p.x - cx) * scale;
    const y = (p.y - cy) * scale;
    return P(cx + x * cos - y * sin + dx + (Math.random() - 0.5) * jitter, cy + x * sin + y * cos + dy + (Math.random() - 0.5) * jitter);
  });
}

let variantOk = 0;
let variantTotal = 0;
for (const sample of drawn) {
  for (let v = 0; v < 8; v += 1) {
    const angle = ((Math.random() - 0.5) * 2 * 11 * Math.PI) / 180;
    const scale = 0.75 + Math.random() * 0.55;
    const points = transform(sample.points, angle, scale, (Math.random() - 0.5) * 60, (Math.random() - 0.5) * 60, 2.5);
    const r = recognize(points);
    variantTotal += 1;
    if (r.digit === sample.label) variantOk += 1;
  }
}
const variantAcc = variantOk / variantTotal;
check('rotated / rescaled / jittered strokes >= 90%', variantAcc >= 0.9, `${(variantAcc * 100).toFixed(0)}% of ${variantTotal}`);

// --- 3. MNIST test digits redrawn as thin strokes -------------------------
type Sample = { label: number; pixels: number[] };
const thin = JSON.parse(readFileSync(join(process.cwd(), 'tests', 'mnist-thin.json'), 'utf8')) as Sample[];
let thinOk = 0;
for (const s of thin) {
  const features = Float32Array.from(s.pixels.map((v) => v / 255));
  if (classifyFeatures(features).digit === s.label) thinOk += 1;
}
const thinAcc = thinOk / thin.length;
console.log(`\nThin-stroke MNIST accuracy: ${(thinAcc * 100).toFixed(1)}% of ${thin.length}\n`);
check('thin-stroke MNIST accuracy >= 92%', thinAcc >= 0.92, `${(thinAcc * 100).toFixed(1)}%`);

// --- 4. Normalisation is position and scale independent -------------------
const seven = drawn[7].points;
const moved = seven.map((p) => ({ x: p.x * 0.6 + 800, y: p.y * 0.6 - 300 }));
check('same digit when the stroke is moved and rescaled', recognize(seven).digit === recognize(moved).digit);

// --- 5. The image handed to the model looks like a digit ------------------
const ink = rasterize(seven).reduce((s, v) => s + (v > 0.2 ? 1 : 0), 0);
check('rasterised stroke has plausible ink coverage', ink > 25 && ink < 220, `${ink} px`);
check('empty stroke produces an empty image', rasterize([]).every((v) => v === 0));
check('uncertain flag is off for a clean digit', recognize(drawn[7].points).uncertain === false);

console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);

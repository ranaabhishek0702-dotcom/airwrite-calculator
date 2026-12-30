import type { HandLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

export const HAND_CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export async function createHandLandmarker(): Promise<HandLandmarker> {
  const { FilesetResolver, HandLandmarker: HL } = await import('@mediapipe/tasks-vision');
  const fileset = await FilesetResolver.forVisionTasks(`${BASE}/mediapipe/wasm`);
  try {
    return await HL.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${BASE}/models/hand_landmarker.task`, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numHands: 1,
      minHandDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  } catch {
    // some browsers/GPUs refuse the GPU delegate; CPU still runs at frame rate
    return HL.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${BASE}/models/hand_landmarker.task`, delegate: 'CPU' },
      runningMode: 'VIDEO',
      numHands: 1,
      minHandDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  }
}

/**
 * How closed the pinch is: distance between thumb tip and index tip, divided by
 * the hand's own size, so it does not depend on how far the hand is from the
 * camera. Roughly 0.15 when pinched, 0.9 when the hand is open.
 */
export function pinchRatio(lm: NormalizedLandmark[]): number {
  const thumb = lm[4];
  const index = lm[8];
  const wrist = lm[0];
  const middleBase = lm[9];
  const gap = Math.hypot(thumb.x - index.x, thumb.y - index.y);
  const size = Math.hypot(wrist.x - middleBase.x, wrist.y - middleBase.y) || 1;
  return gap / size;
}

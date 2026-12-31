# AirWrite — write a sum in the air

A calculator you write with your finger in the air. Your webcam tracks your hand, a small neural network reads the digits you draw, and the sum is worked out in the browser. Nothing is uploaded: the video never leaves the tab and there is no backend.

**Live:** https://airwrite-calculator.vercel.app

## What it does

- Pinch your thumb and index finger together to put the pen down, move to draw, and let go to lift it. The stroke follows your fingertip with smoothing so it does not jitter.
- Write a digit in the air. The stroke is normalised, rasterised to 28x28 and classified by a small network that ships with the page.
- Write the operator in the air too: `−` is one horizontal stroke, `+` is a horizontal and a vertical that cross, `×` is two crossing diagonals, `÷` is a horizontal with a short mark above and below. Each of them can also be written in one continuous motion, without lifting your finger: `+` along the bar and back through it, `×` as a single diagonal, `÷` with the marks joined to the bar. Write at your normal speed: the strokes of one operator and the digit after it can follow each other with no pause at all.
- The answer updates as you go. `=` works the sum out and holds the answer on the page until you write again; if the last operator is still waiting for a number it works out the part that is complete and says what is missing. `C` clears, `⌫` removes the last token, and the keypad and keyboard work as a fallback when the camera is off.

## How it works

```
webcam frame
   -> MediaPipe HandLandmarker (21 landmarks, WASM, on-device)
   -> pinch ratio = |thumb tip - index tip| / hand size, with hysteresis
   -> stroke points, exponentially smoothed
   -> next expected token: digit or operator
        digit:    fit stroke to a 20x20 box, centre on its centre of mass,
                  rasterise to 28x28 with an anti-aliased 2.7 px pen,
                  run a 784-256-128-10 MLP (ReLU, int8 weights, ~235k parameters)
        operator: stroke count, stroke angle and whether strokes cross,
                  scored against the four shapes by rule; a stroke that
                  cannot be part of the operator being drawn finishes it
                  and becomes the next digit, so nothing waits on a timer
   -> expression tokens -> evaluate (x and / before + and -) -> answer
```

Recognition is deliberately split. Digits come from a trained model because there are ten of them and handwriting varies. Operators come from geometry because after a digit only four shapes are possible and they are easy to tell apart by angle and intersection. If the app is not sure, it says so: the token is outlined in amber, and tapping any token opens its alternatives so a wrong reading can be corrected in one tap.

## Accuracy, honestly

- **Model, MNIST test set:** 98.2% on the standard test digits.
- **Model, MNIST test digits redrawn as single-width strokes** (the kind of ink a fingertip makes): 96.0% over 200 held-out digits.
- **Hand-written stroke paths:** 10/10 digits, and 100% over 80 rotated, rescaled and jittered variants (`npm test`).
- Operators: 30 geometric cases pass, including the two-stroke forms, the one-motion forms (`+` with a retrace, `÷` with joined marks, `×` as a single diagonal), sloppy strokes that do not quite cross, and digits written where an operator belongs (none is read as an operator). 27 more checks drive whole sums stroke by stroke with no gap at all between them (`6 + 7`, `6 × 7`, `8 ÷ 2`, `9 − 4`, `9 − 1`, both stroke orders for `+`, each operator in its one-motion form, and the digits on their own). 15 checks cover `=` on its own: whole sums, a sum whose last operator is still being read, an unfinished sum, two numbers side by side, and a divide by zero.

What that does not prove: a webcam cannot be exercised in a headless test, so the tracking and pinch gesture are not covered by the suite. Air writing in a real room is messier than any of the above: uneven lighting, a hand drifting out of frame and the wrong stroke order all cost accuracy. That is why every reading can be corrected, and why the keypad is there.

## Run it

```bash
npm install
npm run dev     # http://localhost:3000
npm test        # recognition tests, no browser needed
npm run build   # static export into out/
```

Append `?harness=1` to the URL to expose `window.__airwrite` (`stroke`, `digit`, `operator`, `clear`, `state`), which lets a script drive the recognition path with synthetic strokes in a browser that has no camera.

The build is a static export (`output: 'export'`), so `out/` can be served by anything. The hand-tracking WASM and the model are vendored in `public/`, so the page has no CDN dependency at runtime.

## Training the model

`tools/train.py` trains the classifier in numpy on MNIST: an MLP of 784-256-128-10, Adam, with random rotation, scaling, translation and stroke-weight jitter. Half of every batch is the original MNIST ink and half is the same digit thinned to a single-pixel stroke and blurred, so the network sees the thin ink a fingertip produces as well as normal handwriting. Weights are quantised to int8 per layer and written to `src/lib/weights.json`, which the page loads and runs with plain TypeScript — no TF.js, no ONNX runtime.

## Limits

- One digit per stroke. Digits that need a second stroke (some people write 4 or 5 that way) are read as two digits; write them in one motion.
- One hand, front-facing camera, reasonable light.
- The operator shapes are the four standard ones; a `÷` drawn as a single slash is not supported.
- A single diagonal is read as `×`; a diagonal steeper than about 65° is too close to a written `1` and is read as a digit instead.
- An operator's strokes are joined by shape, not by timing: a second stroke that fits the operator extends it, and one that does not is read as the next digit. The only clock involved is for an operator nothing follows, such as a minus at the end of a sum, which appears 0.8 s after you lift the pen.
- A `1` written so that it crosses the middle of a `−`, extending above and below it, is the same shape as a `+` and may be read as one. It is flagged as unsure and one tap corrects it; a `1` written at or past the end of the minus is never confused.
- Tested in Chrome. It needs a browser with WebAssembly SIMD for the hand tracker.

## Built with

Next.js 15 (static export), TypeScript, MediaPipe Tasks Vision, and a numpy-trained classifier with no ML runtime in the browser. MIT licensed.

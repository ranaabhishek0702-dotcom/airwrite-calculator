# AirWrite — write a sum in the air

A calculator you write with your finger in the air. Your webcam tracks your hand, a small neural network reads the digits you draw, and the sum is worked out in the browser. Nothing is uploaded: the video never leaves the tab and there is no backend.

**Live:** https://airwrite-calculator.vercel.app

## What it does

- Pinch your thumb and index finger together to put the pen down, move to draw, and let go to lift it. The stroke follows your fingertip with smoothing so it does not jitter.
- Write a digit in the air. The stroke is normalised, rasterised to 28x28 and classified by a small network that ships with the page.
- Write a number of any length. Digits written one after another join into one number: `1` then `2` is 12, `3` `4` `5` is 345. The digits stay separate underneath, so `⌫` takes back one digit at a time (345, then 34, then 3) and a single misread digit can be corrected without touching the rest of the number.
- Write the operator in the air too: `−` is one horizontal stroke, `+` is a horizontal and a vertical that cross, `×` is two crossing diagonals, `÷` is a horizontal with a short mark above and below. Each of them can also be written in one continuous motion, without lifting your finger: `+` along the bar and back through it, `×` as a single diagonal, `÷` with the marks joined to the bar. Write at your normal speed: the strokes of one operator and the digit after it can follow each other with no pause at all.
- The answer updates as you go. `=` works the sum out and holds the answer on the page until you write again; if the last operator is still waiting for a number it works out the part that is complete and says what is missing. `C` clears, `⌫` removes the last token, and the keypad and keyboard work as a fallback when the camera is off.

## How to use

The same instructions are on the page: a short strip under the masthead, and the full guide behind the **How to use** button. Nobody has to leave the page to find them.

1. **Start the camera.** Click **Enable camera** and allow access when the browser asks. Tracking happens in the tab; the video is never uploaded and there is no server.
2. **Put the pen down.** Hold one hand about an arm's length from the camera and touch your thumb and index fingertip together. That is the pen touching the paper. Move your hand to draw; separate the fingers to lift the pen. Nothing is written until the pinch closes, and nothing is read until it opens.
3. **Write a number.** One digit per stroke, written big in the air. Write the next digit straight after it and the two join: `1` then `2` gives 12, and `3` `4` `5` gives 345.
4. **Write an operator.** Four shapes, all drawn in the air:
   - `−` one straight line across;
   - `+` a line across with a line down through its middle, or one motion: along the bar, back to the middle, then down;
   - `×` one diagonal, or two diagonals that cross;
   - `÷` a line across with a short mark above and below it, or the bar and both marks in one motion.

   Write at your normal speed. No pause is needed between an operator and the digit after it, or between the parts of one operator.
5. **Get the answer.** The answer appears under the line as soon as the sum is whole. Press `=` to work it out and keep it on the page: it turns accent, grows, and gets a **worked out** stamp. Writing anything new returns the line to the running answer. If the sum ends on an operator, `=` works out the part that is complete and says what it is waiting for.
6. **Fix a wrong reading.** A reading the app is not sure of is outlined in red and the row of alternatives opens by itself. Pick the right one and the sum updates; **keep** leaves it as it is. Any token can be tapped this way, including one digit of a longer number.
7. **Use the keypad when the camera is off.** The keypad on the right does everything the air does, and the keyboard works too: `0-9`, `+ - * /`, `Enter` for `=`, `Backspace` to take one back, `Esc` to clear. The backspace key removes one digit; `C` clears everything.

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
   -> expression tokens: consecutive digit strokes are one number
   -> evaluate (x and / before + and -) -> answer
```

Recognition is deliberately split. Digits come from a trained model because there are ten of them and handwriting varies. Operators come from geometry because after a digit only four shapes are possible and they are easy to tell apart by angle and intersection. If the app is not sure, it says so: the token is outlined in amber, and tapping any token opens its alternatives so a wrong reading can be corrected in one tap.

## Accuracy, honestly

- **Model, MNIST test set:** 98.2% on the standard test digits.
- **Model, MNIST test digits redrawn as single-width strokes** (the kind of ink a fingertip makes): 96.0% over 200 held-out digits.
- **Hand-written stroke paths:** 10/10 digits, and 100% over 80 rotated, rescaled and jittered variants (`npm test`).
- Operators: 30 geometric cases pass, including the two-stroke forms, the one-motion forms (`+` with a retrace, `÷` with joined marks, `×` as a single diagonal), sloppy strokes that do not quite cross, and digits written where an operator belongs (none is read as an operator). 27 more checks drive whole sums stroke by stroke with no gap at all between them (`6 + 7`, `6 × 7`, `8 ÷ 2`, `9 − 4`, `9 − 1`, both stroke orders for `+`, each operator in its one-motion form, and the digits on their own). 15 checks cover `=` on its own: whole sums, a sum whose last operator is still being read, an unfinished sum and a divide by zero, plus multi-digit numbers (`12 + 34 = 46`, `123`, `12 + 34 ×`), and `⌫` taking one digit off a number rather than the whole number. Whole sums are also driven stroke by stroke through the real recogniser with digits written back to back: `12 + 34`, `12 − 34` and `123`.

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

- A digit can take more than one stroke. The second stroke joins the digit when it is drawn over the ink of the first, which is where the parts of a 4, a 5 or a 7 sit: a 4 written as a stem and a bar reads as 4. A stroke that starts beside the digit is the next digit, so 12 and 345 still read as numbers. If the join is a close call the digit is flagged for one tap of correction instead of being guessed.
- A second stroke that lands on the digit only because you wrote the next digit on top of it will be read as part of the first. Write digits side by side, not overlapping.
- A number is read left to right as you write it, with no decimal point and no sign; use `−` between numbers for a subtraction.
- One hand, front-facing camera, reasonable light.
- The operator shapes are the four standard ones; a `÷` drawn as a single slash is not supported.
- A single diagonal is read as `×`; a diagonal steeper than about 65° is too close to a written `1` and is read as a digit instead.
- An operator's strokes are joined by shape, not by timing: a second stroke that fits the operator extends it, and one that does not is read as the next digit. The only clock involved is for an operator nothing follows, such as a minus at the end of a sum, which appears 0.8 s after you lift the pen.
- A `1` written so that it crosses the middle of a `−`, extending above and below it, is the same shape as a `+` and may be read as one. It is flagged as unsure and one tap corrects it; a `1` written at or past the end of the minus is never confused.
- Tested in Chrome. It needs a browser with WebAssembly SIMD for the hand tracker.

## Built with

Next.js 15 (static export), TypeScript, MediaPipe Tasks Vision, and a numpy-trained classifier with no ML runtime in the browser. MIT licensed.

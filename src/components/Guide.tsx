'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * The guide. A one-line strip that is always on the page, and the full set of
 * instructions in a panel that opens over it, so a first-time visitor never has
 * to leave the page to find out how any of this works.
 */

function Shape({ children }: { children: React.ReactNode }) {
  return (
    <svg className="shape" viewBox="0 0 48 24" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

const Minus = () => (
  <Shape>
    <line x1="7" y1="12" x2="41" y2="12" />
  </Shape>
);

const Plus = () => (
  <Shape>
    <line x1="7" y1="12" x2="41" y2="12" />
    <line x1="24" y1="3" x2="24" y2="21" />
  </Shape>
);

const Times = () => (
  <Shape>
    <line x1="12" y1="4" x2="36" y2="20" />
    <line x1="36" y1="4" x2="12" y2="20" />
  </Shape>
);

const Divide = () => (
  <Shape>
    <line x1="7" y1="12" x2="41" y2="12" />
    <circle cx="24" cy="4.5" r="1.9" />
    <circle cx="24" cy="19.5" r="1.9" />
  </Shape>
);

export default function Guide() {
  const [open, setOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const openRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        openRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  const close = () => {
    setOpen(false);
    openRef.current?.focus();
  };

  return (
    <>
      <section className="guide-strip" aria-label="How to use AirWrite, in short">
        <p className="guide-strip__line">
          <span>Pinch thumb and index to put the pen down</span>
          <span>Write the digits of a number one after another, then an operator</span>
          <span>
            <b>=</b> works it out
          </span>
          <span>Tap a wrong reading to fix it</span>
        </p>
        <button
          ref={openRef}
          className="guide-strip__open"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          aria-controls="airwrite-guide"
        >
          How to use
        </button>
      </section>

      {open && (
        <div className="manual" role="presentation" onClick={close}>
          <div
            className="manual__card"
            id="airwrite-guide"
            role="dialog"
            aria-modal="true"
            aria-labelledby="airwrite-guide-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="manual__head">
              <div>
                <p className="manual__kicker">Instructions</p>
                <h2 className="manual__title" id="airwrite-guide-title">
                  How to use AirWrite
                </h2>
              </div>
              <button ref={closeRef} className="manual__close" onClick={close} aria-label="Close the guide">
                close
              </button>
            </header>

            <div className="manual__body">
              <section className="manual__step">
                <h3>
                  <span>01</span> Start the camera
                </h3>
                <p>
                  Click <b>Enable camera</b> on the left and allow camera access when the browser asks. Your hand is
                  tracked inside this tab: the video is never uploaded and there is no server.
                </p>
                <p className="manual__note">
                  No camera, or nothing reads? Use the keypad on the right instead. Every button there does the same
                  thing.
                </p>
              </section>

              <section className="manual__step">
                <h3>
                  <span>02</span> Put the pen down
                </h3>
                <p>
                  Hold one hand in front of the camera, about an arm&rsquo;s length away. Touch your thumb and index
                  fingertip together: that is the pen touching the paper. Move your hand to draw. Separate the two
                  fingers to lift the pen.
                </p>
                <p className="manual__note">
                  Nothing is written until the pinch closes, and nothing is read until it opens. If a stroke is too
                  small it is ignored as tremor.
                </p>
              </section>

              <section className="manual__step">
                <h3>
                  <span>03</span> Write a number
                </h3>
                <p>
                  Write one digit per stroke, big, in the air in front of you. Write the next digit straight after it
                  and the two join into one number: <b>1</b> then <b>2</b> gives <b>12</b>, and <b>3</b>, <b>4</b>,{' '}
                  <b>5</b> gives <b>345</b>.
                </p>
                <p className="manual__note">
                  Lift the pen in the middle of a digit if you write it that way. A second stroke drawn over the digit
                  you just wrote finishes it: a 4 as a stem and a bar, a 5 as a bar and a belly, a 7 as a bar and a
                  leg. A stroke that starts beside the digit is the next digit, so 12 stays two digits.
                </p>
              </section>

              <section className="manual__step">
                <h3>
                  <span>04</span> Write an operator
                </h3>
                <p>Four shapes, all written in the air like the digits:</p>
                <ul className="manual__shapes">
                  <li>
                    <Minus />
                    <span>
                      <b>−</b> one straight line across.
                    </span>
                  </li>
                  <li>
                    <Plus />
                    <span>
                      <b>+</b> a line across with a line down through its middle. You can do it in one motion too:
                      along the bar, back to the middle, then down.
                    </span>
                  </li>
                  <li>
                    <Times />
                    <span>
                      <b>×</b> one diagonal, or two diagonals that cross.
                    </span>
                  </li>
                  <li>
                    <Divide />
                    <span>
                      <b>÷</b> a line across with a short mark above and below it. The bar and both marks can be one
                      motion.
                    </span>
                  </li>
                </ul>
                <p className="manual__note">
                  Write at your normal speed. You do not have to pause between an operator and the digit after it, or
                  between the parts of one operator.
                </p>
              </section>

              <section className="manual__step">
                <h3>
                  <span>05</span> Get the answer
                </h3>
                <p>
                  The answer appears under the line as soon as the sum is whole. Press <b>=</b> to work it out and keep
                  it on the page: it turns red, grows, and gets a <b>worked out</b> stamp. Write anything new and the
                  line goes back to the running answer.
                </p>
                <p className="manual__note">
                  If the sum ends on an operator, <b>=</b> works out the part that is complete and says what it is
                  waiting for, for example &ldquo;so far; waiting for the number after −&rdquo;.
                </p>
              </section>

              <section className="manual__step">
                <h3>
                  <span>06</span> Fix a wrong reading
                </h3>
                <p>
                  When the app is not sure of a digit or an operator, that token is outlined in red and the row of
                  alternatives opens by itself. Pick the right reading and the sum updates. Tap <b>keep</b> to leave it
                  as it is. Any token can be tapped this way, sure or not, including one digit of a longer number.
                </p>
              </section>

              <section className="manual__step">
                <h3>
                  <span>07</span> The keypad
                </h3>
                <p>
                  The keypad on the right is the fallback for when the camera is off or a stroke will not read. Tap the
                  digits and operators there, or type them: <b>0-9</b>, <b>+ − * /</b>, <b>Enter</b> for =,{' '}
                  <b>Backspace</b> to take one back, <b>Esc</b> to clear.
                </p>
                <p className="manual__note">
                  The backspace key removes one digit, so 345 becomes 34, then 3. <b>C</b> clears everything.
                </p>
              </section>

              <section className="manual__step">
                <h3>
                  <span>08</span> Worth knowing
                </h3>
                <ul className="manual__limits">
                  <li>A digit written across the middle of a − looks like a +. It is flagged as unsure, and one tap fixes it.</li>
                  <li>A very steep diagonal reads as a 1, so keep × at a normal angle.</li>
                  <li>One hand, front-facing camera, decent light. A busy background costs accuracy.</li>
                </ul>
              </section>
            </div>

            <footer className="manual__foot">
              <button className="button button--primary" onClick={close}>
                Got it
              </button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}

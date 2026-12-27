# Hand path tracing

Traces a move that starts and ends with the hand still: 1 to 3 seconds without a stop, or up
to 20 seconds with brief pauses on the way.

1. `PathTracer` finds the start and end from the trend of the acceleration, averaged
   over a third of a second so that hand tremor (4-12 Hz) cancels out.
2. `pathReconstruct` integrates gyro to orientation, removes gravity, and integrates
   twice. A least-squares fit finds the bias, scale and tilt errors that best explain
   what is known: no speed at either end, and gravity pointing down at both.
3. Brief pauses (steady for a third of a second) are used the same way: no speed there, and
   gravity pointing down. Gliding at a steady speed feels the same, so a pause only counts if
   the speed worked out so far is about zero, known well enough to tell, and there is a real
   stroke on both sides. The surest is taken first, then everything is fitted again.
4. The same fit gives the likely error of the path.

Correcting at stops within a move is a known idea; the search on 2026-12-26 found it in
Samsung's EP 1460522 (withdrawn) and US 2004/0260468. This is not a legal check.

## Simulated results (`node test-path.js`, 100 trials each, calibrated sensor)

| Move | Typical error (rms) | 95% below | Plain integration |
|---|---|---|---|
| 1 s | 0.5 cm | 1.0 cm | 0.6 cm |
| 2 s | 0.7-1.1 cm | 2.1 cm | 1.1-2.1 cm |
| 3 s | 1.2-1.6 cm | 3.7 cm | 2.7-4.7 cm |
| 5 s | 3-10 cm | 8-19 cm | 10-68 cm |
| 2-3 s, turned 90 degrees | 1.5-2.7 cm | 5.3 cm | 2.6-6.4 cm |

Strokes of 10 to 25 cm in random directions, with pauses (`ONLY=pauses node test-path.js`):

| Move | Typical error with pauses used | Without |
|---|---|---|
| 2 strokes of 1.2 s, 0.5 s pause | 0.6 cm | 1.2-1.5 cm |
| 4 strokes of 1.2 s, 0.5 s pauses | 0.7 cm | 3.5-4.6 cm |
| 8 strokes of 1.2 s, 0.5 s pauses (13 s) | 0.9 cm | 14-16 cm |
| 4 strokes of 2 s, 0.5 s pauses | 2.3 cm | 8 cm |

Smooth moves of 3 to 7 s had no false pauses.

These are simulations with a guessed tremor and typical sensor errors.

Real check, 2026-12-26: the user reported a 30 cm move as within 3 cm. That covers the
start-to-end distance only; curved shapes and turning moves have not been measured.

## Limits

- Moves under 4 cm are ignored: a knock can look like one of 3 cm.
- Slow moves: 30 cm in 5 s accelerates less than tremor, so the start is noticed late.
  Straight 5 s moves are often worse than stated. Anything this long is marked poor.
- Stopping for more than about 1.1 s ends the move. Slow strokes (2 s) end so gently that a
  half-second pause can already do so: about one such move in six was cut or missed.
- The heading comes from the orientation filter, so it is relative and drifts slowly.
- The traced point is the sensor, near the corner of the board opposite the USB end.

After changing `path-tracer.js`, run the tests (`ONLY=main`, `extra`, `pauses` or `glide` runs
one part, so they can run side by side) and then `python3 embed.py` in the
project folder, which copies it into the dashboard file.

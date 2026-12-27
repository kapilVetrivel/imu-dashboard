/*
 * Hann window and real FFT (Arm's CMSIS-DSP), then bands: every FFT bin on its
 * own up to about 350 Hz and 16 bands per octave above, which is what a
 * logarithmic frequency axis can show. Each band has the level of its strongest
 * bin, so that a pure tone reads the same wherever it is.
 *
 * The page works out the same bands, in sound/spectrum.js.
 */
#include "spectrum.h"

#include <arm_math.h>
#include <math.h>

#define FIRST_BIN 2   /* 30 Hz; below is only drift */
#define END_BIN   983 /* 15 kHz; above, the chip's own filter cuts in */
#define PER_BAND  1.0442737824274138 /* 2^(1/16) */

static arm_rfft_fast_instance_f32 fft;
static float window[SPECTRUM_SIZE];
static float bins[SPECTRUM_SIZE];
static uint16_t edges[SPECTRUM_MAX_BANDS + 1];
static int band_count;

int spectrum_start(void)
{
	int edge = FIRST_BIN;

	for (int i = 0; i < SPECTRUM_SIZE; i++) {
		window[i] = 0.5f - 0.5f * cosf(6.28318531f * i / SPECTRUM_SIZE);
	}
	for (band_count = 0; edge < END_BIN; band_count++) {
		int next = (int)(edge * PER_BAND + 0.5);

		if (band_count == SPECTRUM_MAX_BANDS) {
			return -1;
		}
		edges[band_count] = edge;
		edge = next > edge ? next : edge + 1;
	}
	edges[band_count] = END_BIN;
	return arm_rfft_fast_init_2048_f32(&fft) == ARM_MATH_SUCCESS ? 0 : -1;
}

static float decibels(float power)
{
	return 10.0f * log10f(power + 1e-14f);
}

void spectrum_make(float *samples, float rate_hz, struct spectrum *out)
{
	/* A sine of amplitude 1 gives a bin of size/4 through a Hann window. */
	const float unit = 16.0f / ((float)SPECTRUM_SIZE * SPECTRUM_SIZE);
	float mean = 0, sum = 0;
	int peak = FIRST_BIN;

	for (int i = 0; i < SPECTRUM_SIZE; i++) {
		mean += samples[i] / SPECTRUM_SIZE;
	}
	for (int i = 0; i < SPECTRUM_SIZE; i++) {
		samples[i] = (samples[i] - mean) * window[i];
	}
	arm_rfft_fast_f32(&fft, samples, bins, 0);

	float *power = samples; /* reuses the memory */

	for (int i = 1; i <= END_BIN; i++) {
		power[i] = (bins[2 * i] * bins[2 * i] + bins[2 * i + 1] * bins[2 * i + 1]) * unit;
	}
	for (int i = FIRST_BIN; i < END_BIN; i++) {
		sum += power[i];
		if (power[i] > power[peak]) {
			peak = i;
		}
	}

	for (int b = 0; b < band_count; b++) {
		float strongest = 0;

		for (int i = edges[b]; i < edges[b + 1]; i++) {
			strongest = fmaxf(strongest, power[i]);
		}
		int code = (int)lroundf((decibels(strongest) + 121.5f) / 1.5f);

		out->bands[b] = 45 + (code < 0 ? 0 : code > 81 ? 81 : code);
	}
	out->bands[band_count] = '\0';

	/* How far a tone lies from the strongest bin, and how much of its level that
	 * bin misses, both follow exactly from the shape of the Hann window. */
	int side = power[peak + 1] > power[peak - 1] ? 1 : -1;
	float ratio = sqrtf(power[peak + side] / (power[peak] + 1e-20f));
	float off = fmaxf(0, fminf(0.5f, (2 * ratio - 1) / (ratio + 1)));
	float seen = off < 0.001f ? 1 : sinf(PI * off) / (PI * off * (1 - off * off));

	out->peak_hz10 = lroundf(10 * (peak + side * off) * rate_hz / SPECTRUM_SIZE);
	out->peak_db10 = lroundf(10 * decibels(power[peak] / (seen * seen)));
	out->total_db10 = lroundf(10 * decibels(sum / 1.5f)); /* 1.5: the window's noise bandwidth */
}

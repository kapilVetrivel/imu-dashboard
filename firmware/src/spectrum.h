#ifndef SPECTRUM_H_
#define SPECTRUM_H_

#include <stdint.h>

#define SPECTRUM_SIZE      2048 /* samples: 65.5 ms, so bins are 15.3 Hz apart */
#define SPECTRUM_MAX_BANDS 128

/* Levels are in dBFS: 0 is the loudest sine wave the microphone data can hold. */
struct spectrum {
	int32_t peak_hz10;  /* the strongest frequency, in tenths of Hz */
	int32_t peak_db10;  /* its level, in tenths of dB */
	int32_t total_db10; /* of everything together */
	/* One character per band, low to high: (c - 45) * 1.5 - 121.5 dB.
	 * From 45 up there is no $, * or comma, which have a meaning in the line. */
	char bands[SPECTRUM_MAX_BANDS + 1];
};

/* Call once first. Returns 0 or -1. */
int spectrum_start(void);

/* Works out the spectrum of SPECTRUM_SIZE samples from -1 to 1, which it overwrites. */
void spectrum_make(float *samples, float rate_hz, struct spectrum *out);

#endif

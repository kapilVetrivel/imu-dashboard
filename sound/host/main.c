/* Prints what the board would send for: <Hz> <amplitude> <constant offset> <noise amplitude>. */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include "spectrum.h"

int main(int argc, char **argv)
{
	static float samples[SPECTRUM_SIZE];
	struct spectrum s;
	double hz, size, offset, noise;

	if (spectrum_start() != 0) return 1;
	while (scanf("%lf %lf %lf %lf", &hz, &size, &offset, &noise) == 4) {
		for (int i = 0; i < SPECTRUM_SIZE; i++) {
			samples[i] = offset + size * sin(6.283185307179586 * hz * i / 31250 + 0.7)
				   + noise * (2.0 * rand() / RAND_MAX - 1);
		}
		spectrum_make(samples, 31250, &s);
		printf("7,%d,%d,%d,%s\n", (int)s.peak_hz10, (int)s.peak_db10, (int)s.total_db10, s.bands);
	}
	return 0;
}

/* Stands in for Arm's CMSIS-DSP, so that the tests can run spectrum.c on a computer.
 * Same results layout as arm_rfft_fast_f32, worked out with a simple FFT. */
#include <complex.h>
#include <math.h>
#include <stdint.h>

#define ARM_MATH_SUCCESS 0
#define PI 3.14159265358979f
typedef struct { int size; } arm_rfft_fast_instance_f32;

static int arm_rfft_fast_init_2048_f32(arm_rfft_fast_instance_f32 *s) { s->size = 2048; return ARM_MATH_SUCCESS; }

static void fft_step(double complex *x, double complex *spare, int n)
{
	if (n == 1) return;
	for (int i = 0; i < n / 2; i++) { spare[i] = x[2 * i]; spare[n / 2 + i] = x[2 * i + 1]; }
	fft_step(spare, x, n / 2);
	fft_step(spare + n / 2, x, n / 2);
	for (int k = 0; k < n / 2; k++) {
		double complex t = cexp(-2 * 3.14159265358979 * I * k / n) * spare[n / 2 + k];
		x[k] = spare[k] + t;
		x[k + n / 2] = spare[k] - t;
	}
}

static void arm_rfft_fast_f32(const arm_rfft_fast_instance_f32 *s, float *in, float *out, uint8_t inverse)
{
	static double complex x[2048], spare[2048];
	(void)inverse;
	for (int i = 0; i < s->size; i++) x[i] = in[i];
	fft_step(x, spare, s->size);
	for (int k = 0; k < s->size / 2; k++) { out[2 * k] = creal(x[k]); out[2 * k + 1] = cimag(x[k]); }
	out[1] = creal(x[s->size / 2]);
}

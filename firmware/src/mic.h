#ifndef MIC_H_
#define MIC_H_

#include <stdbool.h>
#include <stdint.h>

/* 2 MHz microphone clock / 64, which every supported chip can make exactly. */
#define MIC_RATE_HZ 31250

/* The microphone is off until a listener asks for it, and turns itself off if
 * the listener does not ask again within this time. */
#define MIC_LEASE_MS 6000

/* Reads characters sent to the board. Each complete $MIC,1*CK line keeps the
 * microphone on for another MIC_LEASE_MS; $MIC,0*CK turns it off. Each link has
 * its own buffer. Safe to call from an interrupt. */
struct mic_command {
	char text[12];
	uint8_t length;
};
void mic_receive(struct mic_command *command, const uint8_t *data, uint32_t length);

/* True while a listener wants the microphone. */
bool mic_wanted(void);

/* Copies the newest `count` samples (at most 2048), as -1 to 1. Returns 0, -EAGAIN if
 * the microphone has not been on for long enough, or its last error. */
int mic_latest(float *out, uint32_t count);

#endif

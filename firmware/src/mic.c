/*
 * Keeps the last 65 ms from the onboard PDM microphone. The sound itself never
 * leaves the board: main.c only sends its spectrum.
 */
#include "mic.h"

#include <errno.h>
#include <string.h>
#include <zephyr/audio/dmic.h>
#include <zephyr/kernel.h>
#include <zephyr/sys/atomic.h>

#define BLOCK_SAMPLES 320 /* about 10 ms */
#define BLOCK_BYTES   (BLOCK_SAMPLES * sizeof(int16_t))
#define BLOCKS        8
#define KEEP          2048 /* a power of two */
#define SETTLE        (MIC_RATE_HZ / 10) /* the microphone's first moments are a thump */

K_MEM_SLAB_DEFINE_STATIC(blocks, BLOCK_BYTES, BLOCKS, 4);
static K_MUTEX_DEFINE(lock);
static K_SEM_DEFINE(wake, 0, 1);

static const struct device *const mic = DEVICE_DT_GET(DT_NODELABEL(dmic_dev));
static int16_t kept[KEEP];
static uint32_t total; /* samples since the microphone started */
static int problem;
static atomic_t lease_end; /* uptime in ms, 0 when off */

bool mic_wanted(void)
{
	uint32_t end = (uint32_t)atomic_get(&lease_end);

	return end != 0 && (int32_t)(end - k_uptime_get_32()) > 0;
}

void mic_receive(struct mic_command *command, const uint8_t *data, uint32_t length)
{
	for (; length > 0; length--, data++) {
		if (*data == '$') {
			command->length = 0;
		}
		if (command->length < sizeof(command->text)) {
			command->text[command->length++] = *data;
		}
		if (command->length != 9 || command->text[0] != '$') {
			continue;
		}
		/* The checksum is the XOR of the characters between '$' and '*'. */
		if (memcmp(command->text, "$MIC,1*5A", 9) == 0) {
			/* |1 because 0 means off */
			atomic_set(&lease_end, (k_uptime_get_32() + MIC_LEASE_MS) | 1);
			k_sem_give(&wake);
		} else if (memcmp(command->text, "$MIC,0*5B", 9) == 0) {
			atomic_set(&lease_end, 0);
		}
	}
}

static int start(void)
{
	struct pcm_stream_cfg stream = {
		.pcm_rate = MIC_RATE_HZ,
		.pcm_width = 16,
		.block_size = BLOCK_BYTES,
		.mem_slab = &blocks,
	};
	struct dmic_cfg config = {
		.io = {
			.min_pdm_clk_freq = 1900000,
			.max_pdm_clk_freq = 2100000,
			.min_pdm_clk_dc = 40,
			.max_pdm_clk_dc = 60,
		},
		.streams = &stream,
		.channel = {
			.req_num_streams = 1,
			.req_num_chan = 1,
			.req_chan_map_lo = dmic_build_channel_map(0, 0, PDM_CHAN_LEFT),
		},
	};
	int ret;

	if (!device_is_ready(mic)) {
		return -ENODEV;
	}
	ret = dmic_configure(mic, &config);
	return ret != 0 ? ret : dmic_trigger(mic, DMIC_TRIGGER_START);
}

static void keep(const int16_t *samples, uint32_t count)
{
	k_mutex_lock(&lock, K_FOREVER);
	for (uint32_t i = 0; i < count; i++) {
		kept[(total + i) % KEEP] = samples[i];
	}
	total += count;
	k_mutex_unlock(&lock);
}

static void forget(int why)
{
	k_mutex_lock(&lock, K_FOREVER);
	total = 0;
	problem = why;
	k_mutex_unlock(&lock);
}

static void listen(void *a, void *b, void *c)
{
	void *block;
	uint32_t size;

	while (1) {
		int ret;

		if (!mic_wanted()) {
			k_sem_take(&wake, K_FOREVER);
			continue;
		}
		forget(0);
		ret = start();
		while (ret == 0 && mic_wanted()) {
			ret = dmic_read(mic, 0, &block, &size, 200);
			if (ret == 0) {
				keep(block, size / sizeof(int16_t));
				k_mem_slab_free(&blocks, block);
			}
		}
		(void)dmic_trigger(mic, DMIC_TRIGGER_STOP);
		while (dmic_read(mic, 0, &block, &size, 50) == 0) {
			k_mem_slab_free(&blocks, block);
		}
		forget(ret);
		if (ret != 0) {
			k_msleep(500); /* then try again */
		}
	}
}
K_THREAD_DEFINE(mic_listener, 1536, listen, NULL, NULL, NULL, 1, 0, 0);

int mic_latest(float *out, uint32_t count)
{
	int ret = 0;

	k_mutex_lock(&lock, K_FOREVER);
	if (total < SETTLE + count) {
		ret = problem != 0 ? problem : -EAGAIN;
	} else {
		for (uint32_t i = 0; i < count; i++) {
			out[i] = kept[(total - count + i) % KEEP] / 32768.0f;
		}
	}
	k_mutex_unlock(&lock);
	return ret;
}

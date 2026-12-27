#include "imu.h"

#include <errno.h>
#include <zephyr/device.h>
#include <zephyr/drivers/i2c.h>
#include <zephyr/kernel.h>
#include <zephyr/sys/byteorder.h>

#define IMU_NODE DT_ALIAS(imu0)

/* LSM6DS3TR-C registers for its buffer (FIFO) */
#define REG_FIFO_CTRL3   0x08
#define REG_FIFO_CTRL5   0x0A
#define REG_FIFO_STATUS1 0x3A
#define REG_FIFO_DATA    0x3E
#define FIFO_GYRO_ACCEL  0x09 /* store every gyro and accelerometer value */
#define FIFO_OFF         0x00
#define FIFO_833HZ       0x3E /* 833 Hz, dropping the oldest when full */
#define STATUS2_OVERRUN  BIT(6)

#define WORDS_PER_SET 6 /* gyro x, y, z then accelerometer x, y, z */
#define POLL_MS       3

#define ACCEL_MM_S2 (0.244f * 9.80665f)   /* per count at +-8 g */
#define GYRO_MDPS   70.0f                 /* per count at +-2000 deg/s */
#define GYRO_RAD_S  (GYRO_MDPS * 1.7453293e-5f)

static const struct device *const imu = DEVICE_DT_GET(IMU_NODE);
static const struct i2c_dt_spec bus = I2C_DT_SPEC_GET(IMU_NODE);

static int restart_buffer(void)
{
	int ret = i2c_reg_write_byte_dt(&bus, REG_FIFO_CTRL5, FIFO_OFF); /* empties it */

	if (ret == 0) {
		ret = i2c_reg_write_byte_dt(&bus, REG_FIFO_CTRL3, FIFO_GYRO_ACCEL);
	}
	if (ret == 0) {
		ret = i2c_reg_write_byte_dt(&bus, REG_FIFO_CTRL5, FIFO_833HZ);
	}
	return ret;
}

int imu_start(void)
{
	int ret;

	k_msleep(50); /* let the IMU boot after its rail comes up */

	/* A reset during a transfer can leave the IMU holding the bus. */
	(void)i2c_recover_bus(bus.bus);

	ret = device_init(imu); /* the driver sets the ranges and data rates */
	if (ret < 0 && ret != -EALREADY) {
		return ret;
	}
	return device_is_ready(imu) ? restart_buffer() : -ENODEV;
}

void imu_recover(void)
{
	(void)i2c_recover_bus(bus.bus);
	(void)restart_buffer();
}

static void add_cross(float out[3], const float a[3], const float b[3], float scale)
{
	out[0] += scale * (a[1] * b[2] - a[2] * b[1]);
	out[1] += scale * (a[2] * b[0] - a[0] * b[2]);
	out[2] += scale * (a[0] * b[1] - a[1] * b[0]);
}

/* A plain average is wrong when the board turns within the interval. So each
 * acceleration is first turned into the frame of the middle set, and the
 * rotation gets the correction for a turning axis (coning). */
static void summarise(const int16_t set[IMU_SETS][WORDS_PER_SET], struct imu_reading *out)
{
	const float dt = 1.0f / IMU_RATE_HZ;
	float angle[IMU_SETS][3]; /* rotation from the start to the middle of each set */
	float turned[3] = {0}, coning[3] = {0}, accel[3] = {0};

	for (int i = 0; i < IMU_SETS; i++) {
		float step[3];

		for (int k = 0; k < 3; k++) {
			step[k] = set[i][k] * GYRO_RAD_S * dt;
			angle[i][k] = turned[k] + step[k] / 2;
		}
		add_cross(coning, turned, step, 0.5f);
		for (int k = 0; k < 3; k++) {
			turned[k] += step[k];
		}
	}

	for (int i = 0; i < IMU_SETS; i++) {
		float from_mid[3], f[3], first[3] = {0};

		for (int k = 0; k < 3; k++) {
			from_mid[k] = angle[i][k] - angle[IMU_SETS / 2][k];
			f[k] = set[i][3 + k] * ACCEL_MM_S2;
			accel[k] += f[k];
		}
		add_cross(first, from_mid, f, 1.0f);
		for (int k = 0; k < 3; k++) {
			accel[k] += first[k];
		}
		add_cross(accel, from_mid, first, 0.5f);
	}

	const float to_mdps = GYRO_MDPS / GYRO_RAD_S / (IMU_SETS * dt);

	for (int k = 0; k < 3; k++) {
		float a = accel[k] / IMU_SETS, g = (turned[k] + coning[k]) * to_mdps;

		out->accel[k] = (int32_t)(a + (a < 0 ? -0.5f : 0.5f));
		out->gyro[k] = (int32_t)(g + (g < 0 ? -0.5f : 0.5f));
	}
}

int imu_read(struct imu_reading *out)
{
	static uint8_t raw[IMU_SETS * WORDS_PER_SET * 2];
	int16_t set[IMU_SETS][WORDS_PER_SET];
	uint8_t status[4];
	uint32_t now;
	int words;

	for (int waited = 0;; waited += POLL_MS) {
		int ret = i2c_burst_read_dt(&bus, REG_FIFO_STATUS1, status, sizeof(status));

		now = k_uptime_get_32();
		if (ret != 0) {
			return ret;
		}
		words = sys_get_le16(status) & 0x7FF;
		if (status[1] & STATUS2_OVERRUN) {
			(void)restart_buffer();
			return -EOVERFLOW;
		}
		if (words >= IMU_SETS * WORDS_PER_SET) {
			break;
		}
		if (waited > 200) {
			return -ETIMEDOUT;
		}
		k_msleep(POLL_MS);
	}

	/* The next word must be a gyro x, or the axes would be mixed up. */
	if ((sys_get_le16(&status[2]) & 0x3FF) % WORDS_PER_SET != 0) {
		(void)restart_buffer();
		return -EOVERFLOW;
	}

	int ret = i2c_burst_read_dt(&bus, REG_FIFO_DATA, raw, sizeof(raw));

	if (ret != 0) {
		return ret;
	}
	for (int i = 0; i < IMU_SETS * WORDS_PER_SET; i++) {
		set[i / WORDS_PER_SET][i % WORDS_PER_SET] = (int16_t)sys_get_le16(&raw[2 * i]);
	}
	summarise(set, out);

	/* Sets still waiting were measured after this interval ended. */
	int waiting = words / WORDS_PER_SET - IMU_SETS;

	out->ms = now - (uint32_t)(waiting * 1000 / IMU_RATE_HZ);
	return 0;
}

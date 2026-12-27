#ifndef IMU_H_
#define IMU_H_

#include <stdint.h>

/* The IMU measures 833 times a second into its own buffer. Each reading here
 * summarises IMU_SETS of those, which gives about 49 readings a second. */
#define IMU_RATE_HZ 833
#define IMU_SETS    17

struct imu_reading {
	uint32_t ms;     /* uptime at the end of the averaged interval */
	int32_t accel[3]; /* mm/s^2, in the sensor's frame at mid-interval */
	int32_t gyro[3];  /* millidegrees/s: the interval's rotation over its length */
};

/* Starts the sensor. Returns 0 or -errno. */
int imu_start(void);

/* Waits for the next reading. Returns 0, -EOVERFLOW if measurements were lost
 * (the next call works again), or another -errno. */
int imu_read(struct imu_reading *out);

/* Frees a stuck bus and restarts the buffer after an error. */
void imu_recover(void);

#endif

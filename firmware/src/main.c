/*
 * Streams the onboard LSM6DS3TR-C over USB serial (115200 baud) and over
 * Bluetooth.
 *
 *   $IMU,<seq>,<ms>,<ax>,<ay>,<az>,<gx>,<gy>,<gz>*<checksum>
 *   $ID,<id>*<checksum>
 *   $BOARD,<kind>*<checksum>
 *   $ERR,<reason>,<code>*<checksum>
 *
 * The ID is the four characters that end the board's Bluetooth name. It
 * and the kind of board are repeated about once a second, so a listener can
 * join at any time.
 *
 * Acceleration is in mm/s^2 and angular rate in millidegrees/s. The checksum
 * is the XOR of every character between '$' and '*', as two hex digits.
 */
#include <errno.h>
#include <stdarg.h>
#include <soc.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/kernel.h>
#include <zephyr/sys/printk.h>
#include <zephyr/sys/reboot.h>

#include "ble.h"
#include "imu.h"

/*
 * About 49 lines a second is close to the limit. The nRF54 boards' USB serial bridge
 * only forwards data promptly after the line has been quiet for a while: 12 ms
 * of quiet gave a 6 ms delay, but 8 ms or less gave delays of seconds. The
 * longest line takes about 7 ms to send.
 */

static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(beat_led), gpios);

#if defined(CONFIG_SOC_NRF54LM20A)
#define BOARD_KIND "nrf54lm20a"
#elif defined(CONFIG_SOC_NRF54L15)
#define BOARD_KIND "nrf54l15"
#elif defined(CONFIG_SOC_NRF52840)
#define BOARD_KIND "nrf52840"
#else
#error "Add this board"
#endif

static void send_line(const char *fmt, ...)
{
	char body[112], line[120];
	uint8_t checksum = 0;
	va_list args;

	va_start(args, fmt);
	vsnprintk(body, sizeof(body), fmt, args);
	va_end(args);

	for (const char *p = body; *p != '\0'; p++) {
		checksum ^= (uint8_t)*p;
	}
	snprintk(line, sizeof(line), "$%s*%02X\n", body, checksum);
	printk("%s", line);
	ble_send_line(line);
}

int main(void)
{
	struct imu_reading r;
	uint32_t seq = 0;
	int ret;

	(void)gpio_pin_configure_dt(&led, GPIO_OUTPUT_INACTIVE);

	ret = imu_start();
	if (ret != 0) {
		/* A device can only be initialised once per boot, so restart to retry. */
		send_line("ERR,init,%d", ret);
		k_msleep(1000);
		sys_reboot(SYS_REBOOT_COLD);
	}

	ret = ble_start();
	if (ret != 0) {
		send_line("ERR,bluetooth,%d", ret); /* USB still works */
	}

	while (1) {
		ret = imu_read(&r);
		if (ret == -EOVERFLOW) {
			seq++; /* shows up as a lost sample */
			continue;
		}
		if (ret != 0) {
			send_line("ERR,read,%d", ret);
			k_msleep(100);
			imu_recover();
			continue;
		}

		send_line("IMU,%u,%u,%d,%d,%d,%d,%d,%d", seq, r.ms, r.accel[0], r.accel[1],
			  r.accel[2], r.gyro[0], r.gyro[1], r.gyro[2]);

		/* Straight after a reading, to leave the quiet time in one piece. */
		if (seq % 50 == 0) {
			send_line("ID,%04X", (unsigned int)(NRF_FICR->DEVICEADDR[0] & 0xFFFF));
		} else if (seq % 50 == 25) {
			send_line("BOARD," BOARD_KIND);
		}

		if (++seq % 25 == 0) {
			(void)gpio_pin_toggle_dt(&led); /* 1 Hz heartbeat */
		}
	}
}

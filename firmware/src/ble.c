/*
 * Sends the same text lines as the USB serial port over the Nordic UART
 * Service, which any Bluetooth serial app also understands. Twice a second it adds
 * $SIG,dBm*CK: how strongly the board receives the connected computer.
 */
#include "ble.h"
#include "mic.h"

#include <string.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/bluetooth/hci.h>
#include <zephyr/bluetooth/services/nus.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/kernel.h>
#include <zephyr/sys/atomic.h>
#include <zephyr/sys/byteorder.h>
#include <zephyr/sys/printk.h>

#define QUEUE_LINES 8
#define SIGNAL_PERIOD_MS 500

K_MSGQ_DEFINE(line_queue, BLE_LINE_SIZE, QUEUE_LINES, 1);

static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET_OR(DT_ALIAS(link_led), gpios, {0}); /* not on every board */

static void show_link(int on)
{
	if (led.port != NULL) {
		(void)gpio_pin_set_dt(&led, on);
	}
}

static atomic_t listening;
static char name[] = CONFIG_BT_DEVICE_NAME " 0000";

static const struct bt_data scan_response[] = {
	BT_DATA_BYTES(BT_DATA_UUID128_ALL, BT_UUID_NUS_SRV_VAL),
};

static void advertise(struct k_work *work)
{
	const struct bt_data ad[] = {
		BT_DATA_BYTES(BT_DATA_FLAGS, BT_LE_AD_GENERAL | BT_LE_AD_NO_BREDR),
		BT_DATA(BT_DATA_NAME_COMPLETE, name, strlen(name)),
	};

	(void)bt_le_adv_start(BT_LE_ADV_CONN_FAST_2, ad, ARRAY_SIZE(ad), scan_response,
			      ARRAY_SIZE(scan_response));
}
static K_WORK_DEFINE(advertise_work, advertise);

static void connected(struct bt_conn *conn, uint8_t err)
{
	if (err != 0) {
		k_work_submit(&advertise_work);
		return;
	}
	show_link(1);
}

static void disconnected(struct bt_conn *conn, uint8_t reason)
{
	atomic_set(&listening, 0);
	show_link(0);
}

/* The connection slot is free again, so the board can be found again. */
static void recycled(void)
{
	k_work_submit(&advertise_work);
}

BT_CONN_CB_DEFINE(conn_callbacks) = {
	.connected = connected,
	.disconnected = disconnected,
	.recycled = recycled,
};

static void listener_changed(bool enabled, void *ctx)
{
	k_msgq_purge(&line_queue);
	atomic_set(&listening, enabled);
}

static void received(struct bt_conn *conn, const void *data, uint16_t length, void *ctx)
{
	static struct mic_command command;

	mic_receive(&command, data, length);
}

static struct bt_nus_cb nus_callbacks = {
	.received = received,
	.notif_enabled = listener_changed,
};

static void get_connection(struct bt_conn *conn, void *found)
{
	struct bt_conn_info info;

	if (bt_conn_get_info(conn, &info) == 0 && info.state == BT_CONN_STATE_CONNECTED) {
		*(struct bt_conn **)found = bt_conn_ref(conn);
	}
}

static int send_text(struct bt_conn *conn, const char *next)
{
	size_t left = strlen(next);

	while (left > 0) {
		size_t part = MIN(left, bt_gatt_get_mtu(conn) - 3);
		int ret = bt_nus_send(conn, next, part);

		if (ret != 0) {
			return ret;
		}
		next += part;
		left -= part;
	}
	return 0;
}

static void send_signal(struct bt_conn *conn)
{
	struct bt_hci_cp_read_rssi *cp;
	struct net_buf *buf, *rsp = NULL;
	uint16_t handle;
	char body[16], line[24];
	uint8_t checksum = 0;

	if (bt_hci_get_conn_handle(conn, &handle) != 0) {
		return;
	}
	buf = bt_hci_cmd_alloc(K_FOREVER);
	cp = net_buf_add(buf, sizeof(*cp));
	cp->handle = sys_cpu_to_le16(handle);
	if (bt_hci_cmd_send_sync(BT_HCI_OP_READ_RSSI, buf, &rsp) != 0) {
		return;
	}
	int8_t rssi = ((struct bt_hci_rp_read_rssi *)rsp->data)->rssi;

	net_buf_unref(rsp);
	if (rssi >= 20) { /* 127 means not available */
		return;
	}
	snprintk(body, sizeof(body), "SIG,%d", rssi);
	for (const char *c = body; *c != '\0'; c++) {
		checksum ^= *c;
	}
	snprintk(line, sizeof(line), "$%s*%02X\n", body, checksum);
	(void)send_text(conn, line);
}

/* Sending may wait for radio buffers, so it has its own thread and can never
 * hold up the sampling loop. */
static void sender(void *a, void *b, void *c)
{
	char line[BLE_LINE_SIZE];
	int64_t next_signal = 0;

	while (1) {
		struct bt_conn *conn = NULL;

		k_msgq_get(&line_queue, line, K_FOREVER);
		bt_conn_foreach(BT_CONN_TYPE_LE, get_connection, &conn);
		if (conn == NULL) {
			continue;
		}

		if (send_text(conn, line) == 0 && k_uptime_get() >= next_signal) {
			next_signal = k_uptime_get() + SIGNAL_PERIOD_MS;
			send_signal(conn);
		}
		bt_conn_unref(conn);
	}
}
K_THREAD_DEFINE(ble_sender, 2048, sender, NULL, NULL, NULL, 5, 0, 0);

void ble_send_line(const char *line)
{
	char item[BLE_LINE_SIZE];

	if (!atomic_get(&listening)) {
		return;
	}
	strncpy(item, line, sizeof(item) - 1);
	item[sizeof(item) - 1] = '\0';
	(void)k_msgq_put(&line_queue, item, K_NO_WAIT);
}

int ble_start(void)
{
	bt_addr_le_t address;
	size_t count = 1;
	int ret;

	if (led.port != NULL) {
		(void)gpio_pin_configure_dt(&led, GPIO_OUTPUT_INACTIVE);
	}
	(void)bt_nus_cb_register(&nus_callbacks, NULL);

	ret = bt_enable(NULL);
	if (ret != 0) {
		return ret;
	}

	/* Tell several boards apart by the end of their Bluetooth address. */
	bt_id_get(&address, &count);
	snprintk(name, sizeof(name), "%s %02X%02X", CONFIG_BT_DEVICE_NAME, address.a.val[1],
		 address.a.val[0]);
	(void)bt_set_name(name);

	k_work_submit(&advertise_work);
	return 0;
}

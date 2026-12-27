#ifndef BLE_H_
#define BLE_H_

/* Starts Bluetooth and advertises as "XIAO IMU xxxx". Returns 0 or -errno. */
int ble_start(void);

/* Queues one line for the connected listener. Never blocks: without a listener,
 * or if the link cannot keep up, the line is dropped. */
void ble_send_line(const char *line);

#endif

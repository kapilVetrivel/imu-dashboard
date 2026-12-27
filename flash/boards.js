/* ---- Which board is it? ----
   The boards this dashboard works with, and how to tell any XIAO board from its USB
   details. A board with a debugger is told apart by its chip instead. */

const BOARDS = { // kind: name, whether it was tried on a real board, and how it is installed
  nrf54lm20a: { name: "XIAO nRF54LM20A Sense, version 1", tested: true, install: "debugger" },
  nrf54l15: { name: "XIAO nRF54L15 Sense", tested: false, install: "debugger" },
  nrf52840: { name: "XIAO nRF52840 Sense", tested: false, install: "serial" },
};
const COMING = ["XIAO MG24 Sense", "XIAO nRF54LM20A Sense, version 2"];

const NO_SENSOR = "It has no motion sensor, so there is nothing for the dashboard to show.";
const NOT_YET = "It has a motion sensor, but the dashboard doesn't support this board yet.";
const USB_BOARDS = { // "maker:product" from Seeed's board files
  "2886:8045": { kind: "nrf52840" }, "2886:0045": { kind: "nrf52840" },
  "2886:8044": { name: "XIAO nRF52840", maybe: true }, "2886:0044": { name: "XIAO nRF52840", maybe: true },
  "2886:802f": { name: "XIAO SAMD21" }, "2886:002f": { name: "XIAO SAMD21" },
  "2886:0046": { name: "XIAO ESP32C3 or ESP32C6" },
  "2886:0056": { name: "XIAO ESP32S3" }, "2886:8056": { name: "XIAO ESP32S3" },
  "2886:0049": { name: "XIAO RA4M1" }, "2886:0058": { name: "XIAO RP2350" },
  "2886:8035": { name: "XIAO CH32X035" }, "2886:00c5": { name: "XIAO STM32C5" },
  "2886:8013": { name: "XIAO nRF54LM20B", soon: true },
  "303a:1001": { name: "ESP32 board, such as a XIAO ESP32C3, C5, C6 or S3" },
  "2e8a:000a": { name: "RP2040 board, such as a XIAO RP2040" }, "2e8a:0003": { name: "RP2040 board, such as a XIAO RP2040" },
  "2e8a:00c0": { name: "RP2040 or RP2350 board" },
};
const CHECK_CHOOSER = { filters: [{ vendorId: 0x2886 }, { vendorId: 0x303A }, { vendorId: 0x2E8A }] };

/* usb: { vendorId, productId, productName }; chip: what identifyChip() found, or
   undefined if the board has no debugger.
   Returns { verdict: "yes" | "likely" | "maybe" | "no", title, text, kind }. */
function judgeBoard(usb, chip) {
  const hex = (n) => n.toString(16).padStart(4, "0");
  const known = USB_BOARDS[`${hex(usb.vendorId)}:${hex(usb.productId)}`], name = usb.productName || "";
  const kind = chip?.kind || known?.kind;
  if (kind === "nrf54l15") {
    return { verdict: "maybe", kind, title: "XIAO nRF54L15", text: "It works if yours is the Sense version, which has the motion sensor. USB can't tell the two versions apart, but the word Sense is on the package." };
  }
  if (kind === "nrf54lm20a") {
    return { verdict: "maybe", kind, title: "XIAO nRF54LM20A, version 1", text: "It works if yours is the Sense version, which has the motion sensor. USB can't tell the two versions apart, but the word Sense is on the package." };
  }
  if (kind) {
    const { name: title, tested } = BOARDS[kind];
    return tested ? { verdict: "yes", kind, title, text: "This board works with the dashboard." }
      : { verdict: "likely", kind, title, text: "It has the right motion sensor and there is firmware for it, but it hasn't been tried on a real board yet." };
  }
  if (known?.maybe) {
    return { verdict: "maybe", kind: "nrf52840", title: known.name, text: "The plain version has no motion sensor and won't work. A Sense Plus can show up under the same name: that one has the sensor and should work." };
  }
  if (known) return { verdict: "no", title: known.name, text: known.soon ? NOT_YET : NO_SENSOR };
  if (/MG24/i.test(name)) return { verdict: "no", title: "XIAO MG24", text: "The Sense version has a motion sensor, but the dashboard doesn't support this board yet." };
  if (/nRF54LM20/i.test(name)) return { verdict: "no", title: "XIAO nRF54LM20A, version 2", text: "The Sense version has a motion sensor, but the dashboard doesn't support version 2 yet." };
  return { verdict: "no", title: name || "Unknown board", text: "This page doesn't recognise it, so it can't say that it works." };
}

if (typeof module !== "undefined") module.exports = { judgeBoard, BOARDS, USB_BOARDS };

// Logitech onboard profile formats (HID++ 0x8100), shared by the driver and the UI.

/**
 * Formats laid out like the PRO X2 SUPERSTRIKE's: per-stage X/Y/lift-off from 0x04, sleep timers at 0x2C,
 * buttons at 0x30, name at 0xA0. Format 7 (PRO X SUPERLIGHT 2) has the same layout without the HITS triggers.
 */
export const isExtendedFormat = (fmt: number) => fmt === 7 || fmt === 8

/** Formats Hubless can read and write. */
export const EDITABLE_FORMATS = [1, 2, 3, 4, 5, 6, 7, 8]

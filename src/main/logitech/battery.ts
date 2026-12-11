// Battery voltage readings (HID++ 0x1001 and 0x1F20) turned into a percentage.
import type { Battery } from '@shared/types'

/** Battery voltage (mV) to percent, Solaar's table for the lithium cells in Logitech devices. */
const VOLTS: [number, number][] = [[4186, 100], [4067, 90], [3989, 80], [3922, 70], [3859, 60], [3811, 50], [3778, 40], [3751, 30], [3717, 20], [3671, 10], [3646, 5], [3579, 2], [3500, 0]]
export function voltsToPercent(mv: number) {
  if (mv >= VOLTS[0][0]) return 100
  if (mv <= VOLTS[VOLTS.length - 1][0]) return 0
  for (let i = 0; i < VOLTS.length - 1; i++) {
    const [vh, ph] = VOLTS[i]
    const [vl, pl] = VOLTS[i + 1]
    if (mv <= vh && mv >= vl) return Math.round(pl + ((ph - pl) * (mv - vl)) / (vh - vl))
  }
  return 0
}

const VOLTAGE_STATUS = ['Charging', 'Fully charged', 'Not charging', 'Charging error']

/**
 * 0x1001 Battery Voltage, function 0: [mV high, mV low, flags]. Flags bit 7: external power; then bits 0-1 say
 * charging, full, not charging or error (Solaar's decipher_battery_voltage).
 */
export function decodeBatteryVoltage(r: ArrayLike<number>): Battery | null {
  const mv = (r[0] << 8) | r[1]
  if (!mv) return null
  const flags = r[2]
  const status = flags & 0x80 ? VOLTAGE_STATUS[flags & 0x03] : 'Discharging'
  return { percent: status === 'Fully charged' ? 100 : voltsToPercent(mv), status, charging: status === 'Charging' }
}

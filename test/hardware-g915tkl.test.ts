// Read-only check on a real G915 TKL behind a LIGHTSPEED receiver. Opt-in:
//   HUBLESS_HW_KBD=1 npx vitest run test/hardware-g915tkl.test.ts
// Picks the keyboard by its wireless id (0x408E), never by slot. Only reads: nothing is written to the keyboard.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const HID = (await import('node-hid')).default
HID.setDriverType('hidraw')
const { HidrawTransport, endpoints, sleep } = await import('../src/main/logitech/hidpp')
const { LogitechDevice, F } = await import('../src/main/logitech/device')
const { LogiKeyboard } = await import('../src/main/logitech/peripheral')

const run = process.env.HUBLESS_HW_KBD === '1'
const WPID = 0x408e

describe.runIf(run)('real G915 TKL', () => {
  let dev: InstanceType<typeof LogitechDevice>

  beforeAll(async () => {
    for (const ep of endpoints().filter((e) => e.receiver)) {
      const t = await HidrawTransport.open(ep.path)
      const slot = (await t.pairedDevices()).find((d) => d.wpid === WPID)?.slot
      if (slot == null) {
        t.close()
        continue
      }
      for (let i = 0; i < 60 && !(await t.ping(slot)); i++) await sleep(1000) // wait for the keyboard to wake
      dev = await new LogitechDevice(t, slot).connect()
      return
    }
    throw new Error('No G915 TKL (wpid 408E) paired to a receiver.')
  }, 90000)

  afterAll(() => dev?.t.close())

  it('reads the battery through 0x1001', async () => {
    expect(dev.has(F.BATTERY_VOLTAGE)).toBe(true)
    const b = await dev.battery()
    console.log('G915 TKL battery:', b)
    expect(b).not.toBeNull()
    expect(b!.percent).toBeGreaterThan(0)
    expect(b!.percent).toBeLessThanOrEqual(100)
  })

  it('shows the battery and brightness as a keyboard', async () => {
    const k = new LogiKeyboard(dev)
    await k.load()
    const st = k.state()
    console.log('G915 TKL state:', { battery: st.battery, charging: st.charging, settings: st.settings.map((s) => `${s.key}=${s.value}`) })
    expect(st.battery).not.toBeNull()
    expect(st.settings.map((s) => s.key)).toContain('brightness')
  })
})

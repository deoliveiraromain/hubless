// Writes to a real G915 TKL's onboard profile, then restores it exactly. Opt-in:
//   HUBLESS_HW_KBD_WRITE=1 npx vitest run test/hardware-g915tkl-onboard.test.ts
// Picks the keyboard by its wireless id (0x408E), never by slot. Saves its memory first (also to
// $HUBLESS_HW_BACKUP if set) and puts every sector back byte for byte at the end.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Action } from '@shared/actions'

process.env.XDG_DATA_HOME = mkdtempSync(join(tmpdir(), 'hubless-hw-'))
const HID = (await import('node-hid')).default
HID.setDriverType('hidraw')
const { HidrawTransport, endpoints, sleep } = await import('../src/main/logitech/hidpp')
const { LogitechDevice } = await import('../src/main/logitech/device')
const { LogiKeyboard } = await import('../src/main/logitech/peripheral')
const { decode, toHex } = await import('../src/main/logitech/profile')

const run = process.env.HUBLESS_HW_KBD_WRITE === '1'
const WPID = 0x408e

describe.runIf(run)('real G915 TKL onboard profile', () => {
  let dev: InstanceType<typeof LogitechDevice>
  let k: InstanceType<typeof LogiKeyboard>
  let orig: Map<number, Uint8Array>
  let sector = 0
  const stored = async () => decode(sector, await dev.readSector(sector), dev.onboard!.fmt)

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
      break
    }
    if (!dev) throw new Error('No G915 TKL (wpid 408E) paired to a receiver.')
    if (dev.onboard?.fmt !== 4) throw new Error(`Expected onboard format 4, got ${dev.onboard?.fmt}: not touching it.`)
    orig = await dev.dumpMemory()
    sector = await dev.currentProfileSector()
    if (process.env.HUBLESS_HW_BACKUP)
      writeFileSync(process.env.HUBLESS_HW_BACKUP, JSON.stringify({ serial: dev.serial, sectors: Object.fromEntries([...orig].map(([s, v]) => [s, toHex(v)])) }, null, 1))
    k = new LogiKeyboard(dev)
    await k.load()
  }, 90000)

  afterAll(async () => {
    if (!dev) return
    for (const [s, raw] of [...orig].sort((a, b) => a[0] - b[0])) {
      const cur = await dev.readSector(s)
      if (toHex(cur) !== toHex(raw)) await dev.writeSector(s, raw)
    }
    await dev.setCurrentProfile(sector)
    const now = await dev.dumpMemory()
    for (const [s, v] of orig) expect(toHex(now.get(s)!)).toBe(toHex(v))
    dev.t.close()
  }, 90000)

  it('shows the F-keys and both lighting zones', () => {
    const keys = k.state().settings.filter((s) => s.group === 'Keys')
    expect(keys.map((s) => s.label)).toEqual(Array.from({ length: 12 }, (_, i) => `F${i + 1} key`))
    expect(k.state().settings.filter((s) => /^light\d$/.test(s.key)).map((s) => s.label)).toEqual(['Logo: effect', 'Main lights: effect'])
  })

  it('remaps F12 in the keyboard', async () => {
    await k.set('gkey11', parseInt(Action.media(0xe2), 16)) // F12 -> Mute
    expect((await stored()).buttons[11]).toBe(Action.media(0xe2))
  }, 60000)

  it('changes the logo effect in the keyboard', async () => {
    await k.set('light0', 3) // colour cycle
    const l = (await stored()).lighting!
    expect(l[0].effect).toBe('cycle')
    expect(l[1]).toEqual(decode(sector, orig.get(sector)!, 4).lighting![1])
  }, 60000)
})

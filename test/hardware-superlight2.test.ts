// Full check on a real PRO X SUPERLIGHT 2 (onboard format 7). Opt-in:
//   HUBLESS_HW_SL2=1 npx vitest run test/hardware-superlight2.test.ts
// Picks the mouse by its wireless id (0x40A9) on any LIGHTSPEED receiver, never by slot: other devices may share it.
// Saves a backup first (also to $HUBLESS_HW_BACKUP if set) and restores the mouse's memory exactly at the end.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

process.env.XDG_DATA_HOME = mkdtempSync(join(tmpdir(), 'hubless-hw-'))
const HID = (await import('node-hid')).default
HID.setDriverType('hidraw')
const { HidrawTransport, endpoints, sleep } = await import('../src/main/logitech/hidpp')
const { LogitechDevice, F } = await import('../src/main/logitech/device')
const { LogitechSession } = await import('../src/main/logitech/session')
const { decode, toHex } = await import('../src/main/logitech/profile')

const run = process.env.HUBLESS_HW_SL2 === '1'
const WPID = 0x40a9

describe.runIf(run)('real PRO X SUPERLIGHT 2', () => {
  let s: InstanceType<typeof LogitechSession>
  let orig: Map<number, Uint8Array>
  let stage0 = 0
  let mode0 = 1
  const liveDpi = async () => {
    const r = await s.dev.call(F.DPI_EXT, 5, [0])
    return (r[1] << 8) | r[2]
  }
  const edit = async (fn: (p: ReturnType<typeof decode>) => void) => {
    const p = structuredClone(s.profiles[s.slotOf(s.activeSector)])
    fn(p)
    await s.saveProfile(p)
  }

  beforeAll(async () => {
    let found: { t: Awaited<ReturnType<typeof HidrawTransport.open>>; slot: number } | null = null
    for (const ep of endpoints().filter((e) => e.receiver)) {
      const t = await HidrawTransport.open(ep.path)
      const slot = (await t.pairedDevices()).find((d) => d.wpid === WPID)?.slot
      if (slot != null) {
        found = { t, slot }
        break
      }
      t.close()
    }
    if (!found) throw new Error('No PRO X SUPERLIGHT 2 (wpid 40A9) paired to a receiver.')
    for (let i = 0; i < 60 && !(await found.t.ping(found.slot)); i++) await sleep(1000) // wait for the mouse to wake
    const dev = await new LogitechDevice(found.t, found.slot).connect()
    if (dev.onboard?.fmt !== 7) throw new Error(`Expected onboard format 7, got ${dev.onboard?.fmt}: not touching it.`)
    mode0 = await dev.onboardMode()
    orig = await dev.dumpMemory()
    if (process.env.HUBLESS_HW_BACKUP)
      writeFileSync(process.env.HUBLESS_HW_BACKUP, JSON.stringify({ serial: dev.serial, sectors: Object.fromEntries([...orig].map(([k, v]) => [k, toHex(v)])) }, null, 1))
    s = new LogitechSession(dev)
    await s.load()
    stage0 = s.stage
  }, 90000)

  afterAll(async () => {
    if (!s) return
    await s.restore(orig)
    await s.dev.setCurrentStage(stage0).catch(() => {})
    const now = await s.dev.dumpMemory()
    for (const [k, v] of orig) expect(toHex(now.get(k)!)).toBe(toHex(v))
    expect(await s.dev.onboardMode()).toBe(1)
    s.dev.t.close()
  }, 90000)

  it('identifies the mouse and loads it as editable', () => {
    expect(s.dev.onboard?.fmt).toBe(7)
    expect(mode0).toBe(1)
    expect(s.editable).toBe(true)
    expect([s.hitsCaps, s.zones]).toEqual([null, []])
    expect(s.profiles.length).toBeGreaterThan(0)
    expect(s.profiles.every((p) => p.hits === null && p.stages.some((st) => st.x > 0))).toBe(true)
  })

  it('reads the profiles exactly as stored', () => {
    for (const p of s.profiles) expect(p.raw).toBe(toHex(orig.get(p.sector)!))
  })

  it('writes DPI stages and the sensor follows live', async () => {
    await edit((p) => {
      p.stages = [800, 1200, 1600, 2400, 3200].map((x) => ({ x, y: x, lod: 2 }))
      p.defaultStage = 0
    })
    expect(await liveDpi()).toBe(800)
    await edit((p) => (p.stages[0] = { x: 1000, y: 1000, lod: 2 }))
    expect(await liveDpi()).toBe(1000)
    const stored = await s.dev.readSector(s.activeSector)
    expect(decode(s.activeSector, stored, 7).stages[0].x).toBe(1000)
    expect(toHex(stored.subarray(0x26, 0x2c))).toBe('ffffffffffff')
  }, 60000)

  it('writes the polling rate', async () => {
    for (const hz of [500, 1000]) {
      await edit((p) => (p.rateHz = hz))
      expect(decode(s.activeSector, await s.dev.readSector(s.activeSector), 7).rateHz).toBe(hz)
    }
  }, 60000)

  it('remaps a button', async () => {
    await edit((p) => (p.buttons[3] = '80020106')) // Back -> Ctrl+C
    const stored = decode(s.activeSector, await s.dev.readSector(s.activeSector), 7)
    expect(stored.buttons[3]).toBe('80020106')
    expect(stored.buttons.slice(0, 3)).toEqual(s.profiles[s.slotOf(s.activeSector)].buttons.slice(0, 3))
  }, 60000)

  it('keeps the live stage valid when stages are switched off', async () => {
    await edit((p) => {
      for (const i of [0, 1, 3, 4]) p.stages[i] = { x: 0, y: 0, lod: 2 }
      p.defaultStage = 2
    })
    expect(await liveDpi()).toBe(1600)
  }, 60000)
})

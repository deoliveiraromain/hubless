import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Action, describeAction, hitsCode, parseHitsCode, snapDpi } from '@shared/actions'

process.env.XDG_DATA_HOME = mkdtempSync(join(tmpdir(), 'hubless-test-'))
const { decode, encode, crcOk, toHex } = await import('../src/main/logitech/profile')
const { FACTORY, SUPERLIGHT2_FACTORY, SimTransport } = await import('../src/main/logitech/sim')
const { LogitechDevice } = await import('../src/main/logitech/device')
const { LogitechSession } = await import('../src/main/logitech/session')

describe('format 8 profile codec', () => {
  it('decodes the factory sector of a real PRO X2 and round-trips byte for byte', () => {
    const p = decode(1, FACTORY, 8)
    expect(crcOk(FACTORY)).toBe(true)
    expect(toHex(encode(p))).toBe(toHex(FACTORY))
    expect(p.stages.map((s) => s.x)).toEqual([800, 1200, 1600, 2400, 3200])
    expect([p.rateHz, p.rateWiredHz]).toEqual([1000, 1000])
    expect(p.hits).toEqual([
      { actuation: 5, rtLevel: 2, rtOn: false, haptics: 3 },
      { actuation: 5, rtLevel: 2, rtOn: false, haptics: 3 }
    ])
    expect(p.buttons.slice(0, 5).map(describeAction)).toEqual(['Left click', 'Right click', 'Middle click', 'Back', 'Forward'])
    expect([p.sleepS, p.offS]).toEqual([60, 300])
  })

  it('encodes every polling rate', () => {
    for (const hz of [125, 250, 500, 1000, 2000, 4000, 8000]) {
      const p = { ...decode(1, FACTORY, 8), rateHz: hz }
      expect(decode(1, encode(p), 8).rateHz).toBe(hz)
    }
  })

  it('keeps names and unknown bytes', () => {
    const raw = encode({ ...decode(1, FACTORY, 8), name: 'Aim ✓' })
    expect(decode(1, raw, 8).name).toBe('Aim ✓')
    expect(toHex(raw.subarray(0xd0, 0xfd))).toBe(toHex(FACTORY.subarray(0xd0, 0xfd)))
  })

  it('packs DPI stages so the firmware never ends up on no stage', () => {
    // The real bug: stages 1, 2, 4, 5 switched off, stage 3 (1600) kept as the start stage.
    const p = decode(1, FACTORY, 8)
    for (const i of [0, 1, 3, 4]) p.stages[i] = { x: 0, y: 0, lod: 2 }
    p.defaultStage = 2
    const q = decode(1, encode(p), 8)
    expect(q.stages.map((s) => s.x)).toEqual([1600, 0, 0, 0, 0])
    expect(q.defaultStage).toBe(0)
  })
})

describe('format 7 profile codec (PRO X SUPERLIGHT 2)', () => {
  // Profile sector 1 as read from a real PRO X SUPERLIGHT 2 (factory profile, start stage set to 3200 by G HUB).
  const REAL = Uint8Array.from(
    Buffer.from(
      '030304002003200302b004b0040240064006026009600902800c800c02000000' +
        '00ff00ffffffffffffffffff3c002c0180010001800100028001000480010008' +
        '80010010ffffffffffffffffffffffffffffffffffffffffffffffffffffffff' +
        'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff' +
        'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff' +
        'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff' +
        'ffffffffffffffffffffffffffffffff0300000000001f400000000300000000' +
        '001f400000000300000000001f403200000300000000001f40320000037069',
      'hex'
    )
  )

  it('decodes a real sector with the SUPERSTRIKE layout and round-trips byte for byte', () => {
    const p = decode(1, REAL, 7)
    expect(crcOk(REAL)).toBe(true)
    expect(toHex(encode(p))).toBe(toHex(REAL))
    expect(p.stages).toEqual([800, 1200, 1600, 2400, 3200].map((x) => ({ x, y: x, lod: 2 })))
    expect([p.defaultStage, p.shiftStage]).toEqual([4, 0])
    expect([p.rateHz, p.rateWiredHz]).toEqual([1000, 1000])
    expect([p.sleepS, p.offS]).toEqual([60, 300])
    expect(p.buttons.slice(0, 5).map(describeAction)).toEqual(['Left click', 'Right click', 'Middle click', 'Back', 'Forward'])
    expect(p.hits).toBeNull()
    expect(p.name).toBe('')
  })

  it('changes only the DPI bytes and the CRC, and leaves the unused HITS bytes alone', () => {
    const p = decode(1, REAL, 7)
    p.stages[1] = { x: 1000, y: 1000, lod: 2 }
    const raw = encode(p)
    const changed = [...raw.keys()].filter((i) => raw[i] !== REAL[i])
    expect(changed.filter((i) => i < 0xfd)).toEqual([0x09, 0x0a, 0x0b, 0x0c])
    expect(toHex(raw.subarray(0x26, 0x2c))).toBe('ffffffffffff')
    expect(crcOk(raw)).toBe(true)
    expect(decode(1, raw, 7).stages[1].x).toBe(1000)
  })

  it('never writes HITS into a format 7 profile, even if asked to', () => {
    const h = { actuation: 3, rtLevel: 2, rtOn: true, haptics: 4 }
    const p = { ...decode(1, REAL, 7), hits: [h, h] }
    expect(toHex(encode(p).subarray(0x26, 0x2c))).toBe('ffffffffffff')
  })

  it('round-trips the factory profile read from the ROM', () => {
    expect(toHex(encode(decode(1, SUPERLIGHT2_FACTORY, 7)))).toBe(toHex(SUPERLIGHT2_FACTORY))
    // The ROM copy differs from the real sector 1 only by its start stage (0 instead of 4) and the CRC.
    const expected = Uint8Array.from(REAL.subarray(0, 0xfd))
    expected[2] = 0
    expect(toHex(SUPERLIGHT2_FACTORY.subarray(0, 0xfd))).toBe(toHex(expected))
  })
})

describe('HITS', () => {
  it('matches the G HUB code format', () => {
    const [l, r] = parseHitsCode('MDAwNDA1MDMwNTEwMDQwMw==')
    expect(l).toEqual({ actuation: 4, rtLevel: 3, rtOn: true, haptics: 4 })
    expect(r).toEqual({ actuation: 5, rtLevel: 5, rtOn: false, haptics: 3 })
    expect(hitsCode(l, r)).toBe('MDAwNDA1MDMwNTEwMDQwMw==')
  })
})

describe('actions and DPI grid', () => {
  it('describes key actions', () => {
    expect(describeAction(Action.key(0x06, 0x01))).toBe('Ctrl+C')
    expect(describeAction(Action.fn(0x07))).toBe('DPI shift (hold)')
  })
  it('snaps to the sensor grid of a real PRO X2', async () => {
    const dev = await new LogitechDevice(new SimTransport(), 1).connect()
    const g = await dev.dpiGrid()
    expect([150, 1234, 7777, 26000, 43950, 99999, 1].map((v) => snapDpi(g, v))).toEqual([150, 1230, 7800, 26000, 44000, 44000, 100])
  })
})

describe('session on the simulated mouse', () => {
  it('saves DPI and HITS and applies them live', async () => {
    const t = new SimTransport()
    const s = new LogitechSession(await new LogitechDevice(t, 1).connect())
    await s.load()
    const p = structuredClone(s.profiles[0])
    p.stages[0] = { x: 1600, y: 1600, lod: 2 }
    p.hits![0] = { actuation: 2, rtLevel: 1, rtOn: true, haptics: 0 }
    await s.saveProfile(p)
    expect(decode(1, await s.dev.readSector(1), 8).stages[0].x).toBe(1600)
    expect(await s.dev.hitsGet(0)).toEqual({ actuation: 2, rtLevel: 1, rtOn: true, haptics: 0 })
  })

  it('edits a format 7 mouse (PRO X SUPERLIGHT 2): DPI saved and live, no triggers, no lighting', async () => {
    const t = new SimTransport('superlight2')
    t.mode = 2 // left in host mode by another tool, as found on a real one
    const s = new LogitechSession(await new LogitechDevice(t, 1).connect())
    await s.load()
    expect(s.dev.onboard?.fmt).toBe(7)
    expect(s.editable).toBe(true)
    expect([s.hitsCaps, s.zones]).toEqual([null, []])
    expect(t.mode).toBe(1)
    expect(s.notice).toMatch(/onboard profiles/)
    const p = structuredClone(s.profiles[0])
    expect(p.hits).toBeNull()
    p.stages[0] = { x: 1000, y: 1000, lod: 2 }
    await s.saveProfile(p)
    const stored = await s.dev.readSector(1)
    expect(decode(1, stored, 7).stages[0].x).toBe(1000)
    expect(toHex(stored.subarray(0x26, 0x2c))).toBe('ffffffffffff')
    const live = await s.dev.call(0x2202, 5, [0])
    expect((live[1] << 8) | live[2]).toBe(1000)
  })

  it('repairs the live stage after a gap, like the real firmware needs', async () => {
    const t = new SimTransport()
    const s = new LogitechSession(await new LogitechDevice(t, 1).connect())
    await s.load()
    const p = structuredClone(s.profiles[0])
    for (const i of [0, 1, 3, 4]) p.stages[i] = { x: 0, y: 0, lod: 2 }
    p.defaultStage = 2
    await s.saveProfile(p)
    expect(t.stage).toBe(0)
    expect(decode(1, await s.dev.readSector(1), 8).stages[0].x).toBe(1600)
  })
})

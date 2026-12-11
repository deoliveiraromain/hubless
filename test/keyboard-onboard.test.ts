// G-key assignments and lighting effects stored in a Logitech keyboard's onboard profile (G915 TKL, format 4).
import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Action, describeAction } from '@shared/actions'

process.env.XDG_DATA_HOME = mkdtempSync(join(tmpdir(), 'hubless-test-'))
const { decode, encode, crcOk, toHex } = await import('../src/main/logitech/profile')
const { KEYBOARD_PROFILE, SimTransport } = await import('../src/main/logitech/sim')
const { LogitechDevice } = await import('../src/main/logitech/device')
const { LogiKeyboard } = await import('../src/main/logitech/peripheral')

const open = async () => {
  const t = new SimTransport('g915tkl')
  const k = new LogiKeyboard(await new LogitechDevice(t, 0xff).connect())
  await k.load()
  return { t, k, st: () => k.state().settings }
}
const value = (a: string) => parseInt(a, 16) >>> 0

describe('format 4 keyboard profile (real G915 TKL sector)', () => {
  it('decodes F1-F12 and the lighting, and round-trips byte for byte', () => {
    const p = decode(1, KEYBOARD_PROFILE, 4)
    expect(crcOk(KEYBOARD_PROFILE)).toBe(true)
    expect(toHex(encode(p))).toBe(toHex(KEYBOARD_PROFILE))
    expect(p.buttons.slice(0, 12).map(describeAction)).toEqual(Array.from({ length: 12 }, (_, i) => `F${i + 1}`))
    expect(p.lighting!.map((l) => [l.effect, l.color])).toEqual([['static', '#9002ff'], ['static', '#9002ff']])
  })
})

describe('keyboard onboard profile', () => {
  it('offers the G-keys by their default key and the lighting of each zone', async () => {
    const { st } = await open()
    const keys = st().filter((s) => s.group === 'Keys')
    expect(keys.map((s) => s.label)).toEqual(Array.from({ length: 12 }, (_, i) => `F${i + 1} key`))
    expect(keys[4].value).toBe(value(Action.key(0x3e)))
    expect(keys[4].options![0]).toEqual({ value: value(Action.key(0x3e)), label: 'F5 (default)' })
    expect(keys[4].options!.some((o) => o.label === 'Mute')).toBe(true)
    expect(st().filter((s) => s.group === 'Lighting effects').map((s) => s.key)).toEqual(['light0', 'light0Color', 'light1', 'light1Color'])
    expect(st().find((s) => s.key === 'light0')!.label).toBe('Logo: effect')
    expect(st().find((s) => s.key === 'light1')!.label).toBe('Main lights: effect')
  })

  it('remaps a key in the keyboard, after a backup, and touches nothing else', async () => {
    const { t, k } = await open()
    await k.set('gkey4', value(Action.media(0xe2))) // F5 -> Mute
    const raw = t.sectors.get(1)!
    expect(crcOk(raw)).toBe(true)
    expect(decode(1, raw, 4).buttons[4]).toBe(Action.media(0xe2))
    const changed = [...raw.keys()].filter((i) => raw[i] !== KEYBOARD_PROFILE[i] && i < 0xfd)
    expect(changed.every((i) => i >= 0x30 && i < 0x34)).toBe(true)
    expect(t.selects).toBe(1) // profile selected again so the keyboard uses it
    expect(existsSync(join(process.env.XDG_DATA_HOME!, 'hubless', 'backups'))).toBe(true)
    expect(readdirSync(join(process.env.XDG_DATA_HOME!, 'hubless', 'backups')).length).toBeGreaterThan(0)
    await k.set('gkey4', value(Action.key(0x3e))) // back to F5
    expect(toHex(t.sectors.get(1)!)).toBe(toHex(KEYBOARD_PROFILE))
  })

  it('changes a zone effect, its colour, speed and brightness', async () => {
    const { t, k, st } = await open()
    await k.set('light1', 2) // breathing
    expect(st().map((s) => s.key)).toContain('light1Speed')
    await k.set('light1Color', 0x00ff00)
    await k.set('light1Speed', 3)
    await k.set('light1Brightness', 40)
    const l = decode(1, t.sectors.get(1)!, 4).lighting!
    expect(l[1]).toEqual({ effect: 'breathing', color: '#00ff00', brightness: 40, speedMs: 3000 })
    expect(l[0]).toEqual(decode(1, KEYBOARD_PROFILE, 4).lighting![0])
    await k.set('light0', 0) // logo off
    expect(decode(1, t.sectors.get(1)!, 4).lighting![0].effect).toBe('off')
    expect(st().map((s) => s.key)).not.toContain('light0Color')
  })

  it('puts a keyboard left in host mode back on its onboard profile', async () => {
    const t = new SimTransport('g915tkl')
    t.mode = 2
    const k = new LogiKeyboard(await new LogitechDevice(t, 0xff).connect())
    await k.load()
    expect(t.mode).toBe(1)
    expect(k.state().note).toMatch(/onboard profile/)
  })

  it('refuses a value that is not offered', async () => {
    const { k } = await open()
    await expect(k.set('gkey0', 0x12345678)).rejects.toThrow('not available')
  })
})

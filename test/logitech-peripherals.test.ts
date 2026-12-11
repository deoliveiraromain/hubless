// Logitech G headsets and keyboards over HID++: telling them from mice, and their settings.
import { describe, expect, it } from 'vitest'
import { decodeBatteryVoltage } from '../src/main/logitech/battery'
import { LogitechDevice } from '../src/main/logitech/device'
import { LogiHeadset, LogiKeyboard, logitechKind, voltsToPercent } from '../src/main/logitech/peripheral'
import { SimTransport } from '../src/main/logitech/sim'

const open = async (model: 'g733' | 'g915' | 'g915tkl' | 'superstrike' | 'g502') => {
  const t = new SimTransport(model)
  return { t, dev: await new LogitechDevice(t, model === 'superstrike' ? 1 : 0xff).connect() }
}

describe('what a Logitech device is', () => {
  it('knows headsets, keyboards (even with onboard memory) and mice apart', async () => {
    expect(await logitechKind((await open('g733')).dev)).toBe('headset')
    expect(await logitechKind((await open('g915')).dev)).toBe('keyboard')
    expect(await logitechKind((await open('g915tkl')).dev)).toBe('keyboard')
    expect(await logitechKind((await open('superstrike')).dev)).toBe('mouse')
    expect(await logitechKind((await open('g502')).dev)).toBe('mouse')
  })
})

describe('Logitech headset', () => {
  it('reads sidetone, EQ, battery and auto power-off', async () => {
    const { dev } = await open('g733')
    const h = new LogiHeadset(dev)
    await h.load()
    const st = h.state()
    expect(st.battery).toBe(voltsToPercent(3900))
    expect(st.settings.find((s) => s.key === 'sidetone')!.value).toBe(30)
    const eq = st.settings.find((s) => s.key === 'eq')!
    expect(eq.bands).toEqual([{ freq: 80, gain: 0 }, { freq: 240, gain: 2 }, { freq: 750, gain: 0 }, { freq: 2200, gain: -3 }, { freq: 6600, gain: 4 }])
    expect([eq.min, eq.max]).toEqual([-12, 12])
    expect(st.settings.find((s) => s.key === 'autoOff')!.value).toBe(30)
  })

  it('writes settings and reads them back', async () => {
    const { t, dev } = await open('g733')
    const h = new LogiHeadset(dev)
    await h.load()
    await h.set('sidetone', 75)
    await h.set('eq', [-4, 0, 3, 6, -12])
    await h.set('autoOff', 15)
    expect([t.sidetone, t.eq, t.autoOff]).toEqual([75, [-4, 0, 3, 6, -12], 15])
    await expect(h.set('sidetone', 140)).rejects.toThrow('outside what this device allows')
    await expect(h.set('eq', [0, 0, 0])).rejects.toThrow('EQ values')
    expect(t.sidetone).toBe(75)
  })
})

describe('Logitech keyboard', () => {
  it('sets brightness, switches the backlight off, and locks keys', async () => {
    const { t, dev } = await open('g915')
    const k = new LogiKeyboard(dev)
    await k.load()
    const st = k.state()
    expect(st.battery).toBe(76)
    expect(st.settings.map((s) => s.key)).toEqual(['brightness', 'lock16', 'lock1', 'lock2', 'lock4', 'lock8'])
    await k.set('brightness', 40)
    expect(t.bright).toEqual({ on: 1, level: 40 })
    await k.set('brightness', 0)
    expect(t.bright.on).toBe(0)
    await k.set('lock16', 1)
    await k.set('lock1', 1)
    expect(t.disabled).toBe(0x11)
    await k.set('lock16', 0)
    expect(t.disabled).toBe(0x01)
  })
})

describe('battery voltage (0x1001)', () => {
  it('decodes a reading from a real G915 TKL', () => {
    // 0f 30 00: 3888 mV on battery.
    expect(decodeBatteryVoltage([0x0f, 0x30, 0x00])).toEqual({ percent: 65, status: 'Discharging', charging: false })
  })

  it('reads the charging state from the flags', () => {
    expect(decodeBatteryVoltage([0x0f, 0xa0, 0x80])).toMatchObject({ status: 'Charging', charging: true })
    expect(decodeBatteryVoltage([0x10, 0x5a, 0x81])).toEqual({ percent: 100, status: 'Fully charged', charging: false })
    expect(decodeBatteryVoltage([0x0f, 0xa0, 0x82])).toMatchObject({ status: 'Not charging', charging: false })
    expect(decodeBatteryVoltage([0x0f, 0xa0, 0x83])).toMatchObject({ status: 'Charging error', charging: false })
    expect(decodeBatteryVoltage([0, 0, 0])).toBeNull()
  })

  it('shows the battery of a keyboard that only has 0x1001, such as the G915 TKL', async () => {
    const { t, dev } = await open('g915tkl')
    t.millivolts = 3888
    const k = new LogiKeyboard(dev)
    await k.load()
    expect(k.state()).toMatchObject({ battery: 65, charging: false })
    expect(k.state().settings.filter((s) => s.group !== 'Keys' && s.group !== 'Lighting effects').map((s) => s.key)).toEqual(['brightness', 'lockWin', 'lockCaps', 'lockMenu', 'lockInsert'])
    t.voltageFlags = 0x80
    await k.refresh()
    expect(k.state().charging).toBe(true)
    expect(await dev.battery()).toMatchObject({ percent: 65, status: 'Charging' })
  })
})

describe('game mode by HID usage (0x4522, G915 TKL)', () => {
  const memory = () => {
    const saved = new Map<string, Record<string, number>>()
    return { saved, store: { load: (k: string) => saved.get(k) ?? null, save: (k: string, v: Record<string, number>) => void saved.set(k, v) } }
  }

  it('offers the locks, sends them, and remembers them', async () => {
    const { t, dev } = await open('g915tkl')
    const { saved, store } = memory()
    const k = new LogiKeyboard(dev, store)
    await k.load()
    expect(k.state().settings.filter((s) => s.group !== 'Keys' && s.group !== 'Lighting effects').map((s) => s.key)).toEqual(['brightness', 'lockWin', 'lockCaps', 'lockMenu', 'lockInsert'])
    expect(t.disabledUsages.size).toBe(0)
    await k.set('lockWin', 1)
    await k.set('lockCaps', 1)
    expect([...t.disabledUsages].sort((a, b) => a - b)).toEqual([0x39, 0xe3, 0xe7])
    await k.set('lockWin', 0)
    expect([...t.disabledUsages]).toEqual([0x39])
    expect(saved.get(dev.serial)).toEqual({ lockWin: 0, lockCaps: 1, lockMenu: 0, lockInsert: 0 })
  })

  it('locks the keys again when the keyboard comes back', async () => {
    const { t, dev } = await open('g915tkl')
    const { store } = memory()
    store.save(dev.serial, { lockWin: 1 })
    t.disabledUsages.clear() // the keyboard forgot them (switched off)
    const k = new LogiKeyboard(dev, store)
    await k.load()
    expect(k.state().settings.find((s) => s.key === 'lockWin')!.value).toBe(1)
    expect([...t.disabledUsages].sort((a, b) => a - b)).toEqual([0xe3, 0xe7])
  })
})

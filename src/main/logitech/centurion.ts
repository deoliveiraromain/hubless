// Logitech's newer headsets (PRO X 2 LIGHTSPEED) over "Centurion", the protocol that replaces HID++ on them: 64-byte
// reports with id 0x51 on usage page 0xFFA0. The protocol facts come from HeadsetControl (github.com/Sapd/HeadsetControl)
// and from reading a real PRO X 2; no code is copied. See NOTES.md for the byte layouts.
//
// Requests go to the dongle, which has a "bridge" feature (0x0003) that passes messages on to the headset. The headset
// reports every setting used here, so the page shows what it really has, and each change is read back.
import type HID from 'node-hid'
import type { DeviceKind, DeviceSetting, PeripheralState, SettingValue } from '@shared/types'
import type { HidIo } from '../headsets/hid-headsets'
import { checkValue, type PeripheralSession } from '../peripheral'
import { LOGITECH, Offline, Timeout } from './hidpp'

const REPORT = 0x51
const SIZE = 64
const SWID = 0x0b
/** longest message that fits one report through the bridge */
const MAX_MESSAGE = 56

const ROOT = 0
export const CF = { BRIDGE: 0x0003, BATTERY: 0x0104, AUTO_SLEEP: 0x0108, SIDETONE: 0x0604 } as const

const MODELS = [{ pid: 0x0af7, name: 'PRO X 2 LIGHTSPEED' }]

/** The HID interface of a supported headset's dongle. */
export function centurionEndpoints(list: HID.Device[]) {
  const out: { path: string; pid: number; name: string }[] = []
  for (const d of list) {
    const m = d.vendorId === LOGITECH && d.usagePage === 0xffa0 && MODELS.find((x) => x.pid === d.productId)
    if (m && d.path && !out.some((e) => e.path === d.path)) out.push({ path: d.path, pid: m.pid, name: m.name })
  }
  return out
}

export class CenturionDevice {
  private queue: Promise<unknown> = Promise.resolve()
  private bridge = 0
  private features = new Map<number, number>()

  constructor(public io: HidIo, private timeoutMs = 1000) {}

  /** One exchange at a time: replies arrive on a shared channel. */
  private serial<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job)
    this.queue = next.catch(() => {})
    return next
  }

  /** Sends a payload, then reads reports until `match` returns something. Anything else (events, late replies) is skipped. */
  private async exchange<T>(payload: number[], match: (p: number[]) => T | undefined): Promise<T> {
    const frame = [REPORT, payload.length + 1, 0, ...payload]
    await this.io.write([...frame, ...new Array(SIZE - frame.length).fill(0)])
    const end = Date.now() + this.timeoutMs
    for (let left = this.timeoutMs; left > 0; left = end - Date.now()) {
      const r = await this.io.read(left)
      if (!r.length) break
      if (r[0] !== REPORT || r[1] < 3) continue
      const found = match(r.slice(3, 2 + r[1]))
      if (found !== undefined) return found
    }
    throw new Timeout('no reply from the headset dongle')
  }

  private direct(index: number, fn: number, params: number[] = []) {
    const fnsw = (fn << 4) | SWID
    return this.exchange([index, fnsw, ...params], (p) => {
      if (p[0] === 0xff && p[1] === index && p[2] === fnsw) throw new Error(`the dongle refused a request (error ${p[3]})`)
      return p[0] === index && p[1] === fnsw ? p.slice(2) : undefined
    })
  }

  private async bridgeIndex() {
    if (!this.bridge) {
      this.bridge = (await this.direct(ROOT, 0, [CF.BRIDGE >> 8, CF.BRIDGE & 0xff]))[0] ?? 0
      if (!this.bridge) throw new Error('the dongle has no link to a headset')
    }
    return this.bridge
  }

  private async linked() {
    const r = await this.direct(await this.bridgeIndex(), 0)
    return !!((r[2] << 8) | r[3]) // number of headsets connected
  }

  /** Whether the headset is switched on and in range. */
  connected() {
    return this.serial(() => this.linked())
  }

  private async viaBridge(index: number, fn: number, params: number[] = []) {
    const bridge = await this.bridgeIndex()
    const send = (1 << 4) | SWID
    const fnsw = (fn << 4) | SWID
    const msg = [0, index, fnsw, ...params]
    if (msg.length > MAX_MESSAGE) throw new Error('message too long for the headset')
    try {
      // The dongle first confirms the send (same fn/software id), then the headset's answer comes as an event (software id 0).
      return await this.exchange([bridge, send, msg.length >> 8, msg.length & 0xff, ...msg], (p) => {
        if (p[0] === 0xff && p[1] === bridge && p[2] === send) throw new Error(`the dongle refused a request (error ${p[3]})`)
        if (p[0] !== bridge || p[1] !== 0x10 || p[4] !== 0) return undefined
        if (p[5] === 0xff && p[6] === index && p[7] === fnsw) throw new Error(`the headset refused a request (error ${p[8]})`)
        return p[5] === index && p[6] === fnsw ? p.slice(7) : undefined
      })
    } catch (e) {
      // With the headset off the dongle refuses, or confirms and then nothing follows: ask it which it is.
      if (!(await this.linked().catch(() => true))) throw new Offline('the headset is switched off')
      throw e
    }
  }

  private async featureIndex(id: number) {
    let i = this.features.get(id)
    if (i === undefined) {
      i = (await this.viaBridge(ROOT, 0, [id >> 8, id & 0xff]))[0] ?? 0
      this.features.set(id, i)
    }
    return i
  }

  /** Whether the headset has a feature (index 0 means it doesn't). */
  has(id: number) {
    return this.serial(async () => (await this.featureIndex(id)) !== 0)
  }

  /** Calls a headset feature. */
  call(id: number, fn: number, params: number[] = []) {
    return this.serial(async () => {
      const i = await this.featureIndex(id)
      if (!i) throw new Error(`the headset has no feature 0x${id.toString(16).padStart(4, '0')}`)
      return this.viaBridge(i, fn, params)
    })
  }
}

export class CenturionHeadset implements PeripheralSession {
  kind: DeviceKind = 'headset'
  settings: DeviceSetting[] = []
  battery: number | null = null
  charging = false
  off = false
  private loaded = false
  private dev: CenturionDevice

  constructor(public io: HidIo, public name: string, timeoutMs?: number) {
    this.dev = new CenturionDevice(io, timeoutMs)
  }

  /** the manager closes devices through `t` */
  get t() {
    return this.io
  }

  close() {
    this.io.close()
  }

  /** The dongle answers with the headset off too; its settings are read once it is switched on. */
  async load() {
    this.loaded = false
    await this.refresh()
  }

  async refresh() {
    try {
      if (!(await this.dev.connected())) throw new Offline('the headset is switched off')
      // Read again after every switch-on: the headset may have been changed elsewhere meanwhile.
      if (!this.loaded || this.off) await this.readSettings()
      await this.readBattery()
      this.off = false
    } catch (e) {
      if (!(e instanceof Offline)) throw e
      this.off = true
      this.charging = false
    }
  }

  private async readBattery() {
    if (!(await this.dev.has(CF.BATTERY))) return
    const r = await this.dev.call(CF.BATTERY, 0)
    if (r[0] > 100) return
    this.battery = r[0]
    this.charging = r[2] === 1 || r[2] === 2
  }

  private async readSettings() {
    const settings: DeviceSetting[] = []
    if (await this.dev.has(CF.SIDETONE))
      settings.push({ key: 'sidetone', label: 'Sidetone', hint: 'Hear your own voice in the headset while you talk', group: 'Microphone', kind: 'slider', value: (await this.sidetone()).level, min: 0, max: 100, step: 1, unit: '%', zeroLabel: 'Off' })
    if (await this.dev.has(CF.AUTO_SLEEP)) {
      const mins = (await this.dev.call(CF.AUTO_SLEEP, 0))[0]
      settings.push({ key: 'autoOff', label: 'Turn off when idle', hint: 'Switches the headset off after this long without sound', group: 'Power', kind: 'slider', value: mins, min: 0, max: Math.max(60, mins), step: 5, unit: ' min', zeroLabel: 'Never' })
    }
    this.settings = settings
    this.loaded = true
  }

  /** [count, microphone id, level]; newer headsets put one more byte before the level. */
  private async sidetone() {
    const r = await this.dev.call(CF.SIDETONE, 0)
    return { mic: r[1], extra: r.slice(2, -1), level: r[r.length - 1] }
  }

  state(): PeripheralState {
    return {
      settings: this.settings, battery: this.off ? null : this.battery, charging: this.charging,
      note: 'The equalizer of this headset isn’t supported yet; it keeps its own.'
    }
  }

  async set(key: string, value: SettingValue) {
    const s = this.settings.find((x) => x.key === key)
    const v = checkValue(s, value) as number
    if (key === 'sidetone') {
      const { mic, extra } = await this.sidetone()
      await this.dev.call(CF.SIDETONE, 1, [mic, ...extra, v])
      s!.value = (await this.sidetone()).level
    } else {
      // Headsets with lights carry their timers after the minutes: send those back unchanged.
      const rest = (await this.dev.call(CF.AUTO_SLEEP, 0)).slice(1)
      await this.dev.call(CF.AUTO_SLEEP, 1, [v, ...rest])
      s!.value = (await this.dev.call(CF.AUTO_SLEEP, 0))[0]
    }
    if (s!.value !== v) throw new Error('The headset didn’t keep that change. Try again; if it keeps happening, copy a device report from Device settings.')
  }
}

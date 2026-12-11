// What a Logitech G keyboard keeps in its onboard profile (0x8100, G-series formats 1-6, e.g. the G915 TKL's format 4):
// the G-key assignments and the lighting effects. Writing them there means the keyboard does it by itself: no key is
// diverted to the computer (0x8010 software control, which makes every G-key go through software), nothing depends
// on Hubless running, and it works on any computer.
//
// Profile layout, as read on a G915 TKL: 4-byte key actions from 0x20 (G1-G12 = F1-F12 on the TKL, then M-key
// entries), the same encoding as mouse buttons; lighting entries at 0xD0/0xDB (copied at 0xE6/0xF1), in the order of
// the keyboard's RGB clusters (logo, then keys).
import { Action, KEYS, MEDIA, describeAction } from '@shared/actions'
import type { DeviceSetting, LightEffect, LightSetting, ProfileData, SettingValue } from '@shared/types'
import * as storage from '../storage'
import { checkValue } from '../peripheral'
import type { LogitechDevice } from './device'
import { DEFAULT_SPEED, LIGHT_SECTOR_MIN, ZONE_NAMES } from './lighting'
import { decode, encode } from './profile'

const GKEYS = 0x8010
const ONBOARD = 1

const toValue = (action: string) => parseInt(action, 16) >>> 0
const toAction = (v: number) => (v >>> 0).toString(16).padStart(8, '0')

const EFFECTS: [LightEffect, string][] = [['off', 'Off'], ['static', 'One colour'], ['breathing', 'Breathing'], ['cycle', 'Colour cycle']]
const OTHER_EFFECT = 9

/** What a G-key can be set to, besides its default: the common keys of a full keyboard and the media keys. */
function keyChoices(): string[] {
  const keys = [
    ...Array.from({ length: 12 }, (_, i) => 0x3a + i), // F1-F12
    ...Array.from({ length: 12 }, (_, i) => 0x68 + i), // F13-F24
    0x46, 0x47, 0x48, 0x49, 0x4a, 0x4b, 0x4c, 0x4d, 0x4e, 0x29, 0x39
  ]
  return [Action.disabled(), ...Object.keys(MEDIA).map((c) => Action.media(Number(c))), ...keys.filter((u) => KEYS[u]).map((u) => Action.key(u))]
}

export class KeyboardOnboard {
  settings: DeviceSetting[] = []
  note?: string
  private profile!: ProfileData
  private factory: ProfileData | null = null
  private sector = 0
  private gkeys = 0
  private zones: string[] = []
  private backedUp = false

  private constructor(private dev: LogitechDevice) {}

  /** Null when the keyboard has no onboard profile Hubless can edit. */
  static async open(dev: LogitechDevice): Promise<KeyboardOnboard | null> {
    const o = dev.onboard
    if (!o || o.fmt < 1 || o.fmt > 6 || o.sectorSize < LIGHT_SECTOR_MIN) return null
    const k = new KeyboardOnboard(dev)
    await k.load()
    return k
  }

  private async load() {
    const d = this.dev
    if ((await d.onboardMode()) !== ONBOARD) {
      // Another tool left the keyboard in host mode, where its stored profile (keys and lighting) is ignored.
      await d.setOnboardMode(ONBOARD)
      this.note = 'Switched the keyboard back to its onboard profile.'
    }
    this.sector = await d.currentProfileSector()
    this.profile = decode(this.sector, await d.readSector(this.sector), d.onboard!.fmt)
    const rom = await d.factorySector()
    this.factory = rom ? decode(this.sector, rom, d.onboard!.fmt) : null
    this.gkeys = d.has(GKEYS) ? Math.min(16, (await d.call(GKEYS, 0))[0]) : 0
    const locs = await d.lightZones()
    const n = this.profile.lighting?.length ?? 0
    this.zones = Array.from({ length: n }, (_, i) => (locs.length === n && ZONE_NAMES[locs[i]] ? ZONE_NAMES[locs[i]] : `Zone ${i + 1}`))
    this.build()
  }

  handles(key: string) {
    return /^(gkey|light)\d/.test(key)
  }

  private defaultOf(i: number) {
    return this.factory?.buttons[i] ?? this.profile.buttons[i]
  }

  private build() {
    const s: DeviceSetting[] = []
    const where = `Saved in the keyboard's profile ${this.sector}: it works without Hubless and on other computers.`
    for (let i = 0; i < this.gkeys; i++) {
      const def = this.defaultOf(i)
      const cur = this.profile.buttons[i]
      const named = describeAction(def)
      const options = new Map<number, string>([[toValue(def), `${named} (default)`]])
      if (!options.has(toValue(cur))) options.set(toValue(cur), `${describeAction(cur)} (current)`)
      for (const a of keyChoices()) if (!options.has(toValue(a))) options.set(toValue(a), describeAction(a))
      s.push({
        key: `gkey${i}`, label: def.startsWith('8002') ? `${named} key` : `G${i + 1}`, hint: i === 0 ? where : undefined, group: 'Keys',
        kind: 'choice', value: toValue(cur), options: [...options].map(([value, label]) => ({ value, label }))
      })
    }
    this.profile.lighting?.forEach((l, z) => {
      const name = this.zones[z]
      const effects = EFFECTS.map(([e, label], i) => ({ value: i, label, e }))
      const cur = effects.find((x) => x.e === l.effect)?.value ?? OTHER_EFFECT
      s.push({
        key: `light${z}`, label: `${name}: effect`, hint: z === 0 && !this.gkeys ? where : undefined, group: 'Lighting effects', kind: 'choice', value: cur,
        options: [...effects.map(({ value, label }) => ({ value, label })), ...(cur === OTHER_EFFECT ? [{ value: OTHER_EFFECT, label: 'Other (kept as it is)' }] : [])]
      })
      if (l.effect === 'static' || l.effect === 'breathing')
        s.push({ key: `light${z}Color`, label: `${name}: colour`, group: 'Lighting effects', kind: 'color', value: parseInt(l.color.slice(1), 16) })
      if (l.effect === 'breathing' || l.effect === 'cycle') {
        s.push({ key: `light${z}Speed`, label: `${name}: speed`, group: 'Lighting effects', kind: 'slider', value: Math.round(l.speedMs / 1000), min: 1, max: 30, step: 1, unit: ' s' })
        s.push({ key: `light${z}Brightness`, label: `${name}: brightness`, group: 'Lighting effects', kind: 'slider', value: l.brightness, min: 1, max: 100, step: 1, unit: '%' })
      }
    })
    this.settings = s
  }

  async set(key: string, value: SettingValue) {
    const v = checkValue(this.settings.find((s) => s.key === key), value) as number
    const next = structuredClone(this.profile)
    const g = /^gkey(\d+)$/.exec(key)
    const l = /^light(\d+)(Color|Speed|Brightness)?$/.exec(key)
    if (g) next.buttons[Number(g[1])] = toAction(v)
    else if (l && next.lighting) {
      const z = Number(l[1])
      const cur: LightSetting = next.lighting[z]
      if (!l[2]) {
        if (v === OTHER_EFFECT) return
        const effect = EFFECTS[v][0]
        if (effect === cur.effect) return
        const speedMs = effect === 'cycle' ? DEFAULT_SPEED.cycle : effect === 'breathing' ? DEFAULT_SPEED.breathing : cur.speedMs
        next.lighting[z] = { ...cur, effect, speedMs, brightness: cur.brightness || 100 }
      } else if (l[2] === 'Color') next.lighting[z] = { ...cur, color: '#' + v.toString(16).padStart(6, '0') }
      else if (l[2] === 'Speed') next.lighting[z] = { ...cur, speedMs: v * 1000 }
      else next.lighting[z] = { ...cur, brightness: v }
    } else throw new Error('That setting is not available on this device.')
    await this.save(next)
  }

  private async save(next: ProfileData) {
    const d = this.dev
    if (!this.backedUp) {
      storage.saveBackup(d.serial, d.name, d.onboard!.fmt, await d.dumpMemory(), 'before-changes')
      this.backedUp = true
    }
    const raw = encode(next)
    await d.writeSector(this.sector, raw) // verified byte for byte
    this.profile = decode(this.sector, raw, d.onboard!.fmt)
    await d.setCurrentProfile(this.sector) // the keyboard reads keys and lighting when its profile is selected
    this.build()
  }
}

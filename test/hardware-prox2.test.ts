// Check on a real PRO X 2 LIGHTSPEED, switched on. Opt-in: HUBLESS_HW_PROX2=1 npx vitest run test/hardware-prox2.test.ts
// Changes sidetone and auto power-off, and puts both back at the end.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const HID = (await import('node-hid')).default
HID.setDriverType('hidraw')
const { NodeHidIo } = await import('../src/main/headsets/hid-headsets')
const { CenturionHeadset, centurionEndpoints } = await import('../src/main/logitech/centurion')

describe.runIf(process.env.HUBLESS_HW_PROX2 === '1')('real PRO X 2 LIGHTSPEED', () => {
  let h: InstanceType<typeof CenturionHeadset>
  const value = (key: string) => h.settings.find((s) => s.key === key)!.value as number
  const before: Record<string, number> = {}

  beforeAll(async () => {
    const [ep] = centurionEndpoints(HID.devices())
    h = new CenturionHeadset(await NodeHidIo.open(ep.path), ep.name)
    await h.load()
    for (const k of ['sidetone', 'autoOff']) before[k] = value(k)
    console.log('found', before, h.state().battery, h.state().charging)
  })
  afterAll(async () => {
    for (const [k, v] of Object.entries(before)) await h.set(k, v)
    await h.load()
    console.log('restored', value('sidetone'), value('autoOff'))
    expect([value('sidetone'), value('autoOff')]).toEqual([before.sidetone, before.autoOff])
    h.close()
  })

  it('reads the battery', () => {
    expect(h.off).toBe(false)
    expect(h.state().battery).toBeGreaterThan(0)
  })
  it('keeps a new sidetone level and auto power-off time', async () => {
    const level = before.sidetone === 20 ? 25 : 20
    const mins = before.autoOff === 30 ? 15 : 30
    await h.set('sidetone', level)
    await h.set('autoOff', mins)
    await h.load()
    expect([value('sidetone'), value('autoOff')]).toEqual([level, mins])
  })
})

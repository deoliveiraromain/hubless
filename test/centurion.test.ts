// Logitech PRO X 2 LIGHTSPEED (Centurion): replies as captured from a real headset and its dongle.
import { describe, expect, it } from 'vitest'
import type { HidIo } from '../src/main/headsets/hid-headsets'
import { CenturionHeadset, centurionEndpoints } from '../src/main/logitech/centurion'
import { endpoints } from '../src/main/logitech/hidpp'

const SUB = [0x0000, 0x0001, 0x0101, 0x0100, 0x0104, 0x010a, 0x0108, 0x0604, 0x0602, 0x0636]

class SimDongle implements HidIo {
  on = true
  battery = [0x52, 0x52, 0]
  sidetone = [1, 1, 0]
  sleep = [0]
  stuck = false
  writes: number[][] = []
  /** requests that reached the headset: [feature id, fn, ...params] */
  sent: number[][] = []
  out: number[][] = []
  private reply(p: number[]) {
    const f = [0x51, p.length + 1, 0, ...p]
    this.out.push([...f, ...new Array(64 - f.length).fill(0)])
  }
  async write(d: number[]) {
    this.writes.push(d)
    const p = d.slice(3, 2 + d[1])
    if (p[0] === 0) return this.reply([0, p[1], p[2] === 0 && p[3] === 3 ? 3 : 0, 0, 1])
    if (p[0] !== 3) return
    if (p[1] >> 4 === 0) return this.reply([3, p[1], 0x03, 0x7a, 0, this.on ? 1 : 0, 1])
    if (!this.on) return this.reply([0xff, 3, p[1], 5])
    this.reply([3, p[1]])
    const [, index, fnsw, ...params] = p.slice(4)
    const id = SUB[index]
    const fn = fnsw >> 4
    if (fn === 1 && !this.stuck) {
      if (id === 0x0604) this.sidetone = [1, ...params]
      if (id === 0x0108) this.sleep = params
    }
    if (index) this.sent.push([id, fn, ...params])
    const data = index === 0 ? [Math.max(0, SUB.indexOf((params[0] << 8) | params[1])), 0, 1] : fn === 1 ? [] : id === 0x0104 ? this.battery : id === 0x0604 ? this.sidetone : this.sleep
    const m = [0, index, fnsw, ...data]
    this.reply([3, 0x10, 0, m.length, ...m])
  }
  async read() {
    return this.out.shift() ?? []
  }
  close() {}
}

const open = async (io = new SimDongle()) => {
  const h = new CenturionHeadset(io, 'PRO X 2 LIGHTSPEED', 200)
  await h.load()
  io.sent = []
  return { io, h }
}
const value = (h: CenturionHeadset, key: string) => h.settings.find((s) => s.key === key)?.value

describe('Logitech PRO X 2 LIGHTSPEED', () => {
  it('sends the request a real dongle answers', async () => {
    const { io } = await open()
    expect(io.writes[0].slice(0, 7)).toEqual([0x51, 5, 0, 0, 0x0b, 0, 3])
    expect(io.writes.every((w) => w.length === 64)).toBe(true)
  })

  it('reads battery, sidetone and auto power-off', async () => {
    const io = new SimDongle()
    io.sidetone = [1, 1, 35]
    io.sleep = [30]
    const { h } = await open(io)
    expect(h.state()).toMatchObject({ battery: 82, charging: false })
    expect([value(h, 'sidetone'), value(h, 'autoOff')]).toEqual([35, 30])
    io.battery = [0x53, 0x53, 1]
    await h.refresh()
    expect(h.state()).toMatchObject({ battery: 83, charging: true })
  })

  it('writes a setting and reads it back', async () => {
    const { io, h } = await open()
    await h.set('sidetone', 40)
    await h.set('autoOff', 15)
    expect(io.sent.filter((s) => s[1] === 1)).toEqual([[0x0604, 1, 1, 40], [0x0108, 1, 15]])
    expect([value(h, 'sidetone'), value(h, 'autoOff')]).toEqual([40, 15])
    io.stuck = true
    await expect(h.set('sidetone', 10)).rejects.toThrow('didn’t keep')
    await expect(h.set('sidetone', 101)).rejects.toThrow('outside')
  })

  it('keeps the other bytes of longer replies', async () => {
    const io = new SimDongle()
    io.sidetone = [1, 1, 0xff, 20]
    io.sleep = [5, 3, 7]
    const { h } = await open(io)
    await h.set('sidetone', 40)
    await h.set('autoOff', 10)
    expect(io.sent.filter((s) => s[1] === 1)).toEqual([[0x0604, 1, 1, 0xff, 40], [0x0108, 1, 10, 3, 7]])
  })

  it('shows a headset that is off, and reads its settings when it comes on', async () => {
    const io = new SimDongle()
    io.on = false
    const { h } = await open(io)
    expect([h.off, h.state().battery, h.settings.length]).toEqual([true, null, 0])
    io.on = true
    await h.refresh()
    expect([h.off, h.state().battery, h.settings.length]).toEqual([false, 82, 2])
    io.on = false
    await expect(h.set('sidetone', 10)).rejects.toThrow('switched off')
  })

  it('ignores events and late replies', async () => {
    const { io, h } = await open()
    io.out.push([0x51, 5, 0, 3, 0, 0, 0], [0x51, 9, 0, 3, 0x10, 0, 4, 0, 4, 0x1b, 99])
    await h.refresh()
    expect([h.off, h.state().battery]).toEqual([false, 82])
  })

  it('is found on its own interface, which the HID++ driver leaves alone', () => {
    const d = (productId: number, iface: number, usagePage: number) => ({ vendorId: 0x046d, productId, interface: iface, usagePage, path: `/dev/hidraw${iface}`, release: 0 })
    const list = [d(0x0af7, 3, 0x000c), d(0x0af7, 3, 0xffa0)] as never
    expect(centurionEndpoints(list).map((e) => e.path)).toEqual(['/dev/hidraw3'])
    expect(endpoints(list)).toEqual([])
    expect(endpoints([d(0x0ac4, 3, 0xffa0)] as never)).toHaveLength(1)
  })
})

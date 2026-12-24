Page({
  data: { variant: '', pad: 0, mode: '', status: '', hits: 0, events: [], reason: '' },
  onLoad({ run, pad }) {
    const variant = this.route.split('/').pop()
    this.data.run = run || 'manual'
    this.setData({ variant, pad: Number(pad) || 0 })
  },
  record(e) {
    const field = e.currentTarget.dataset.field
    this.data.events.push([e.type, field, e.detail.value || ''])
  },
  submit(e) {
    const { title, amount } = e.detail.value
    const valid = title === '工资收入' && amount === '123.45'
    this.data.events.push(['submit', valid, title, amount])
    this.setData({ status: valid ? '已核验' : '内容有误' })
  },
  behind() {
    this.data.events.push(['behind'])
    this.setData({ hits: this.data.hits + 1 })
  },
  shield() { this.data.events.push(['shield']) },
  launch() {
    this.data.events.push(['open'])
    const done = status => {
      this.data.events.push(['done', status])
      this.setData({ status })
    }
    if (this.data.variant === 'checkout') {
      this.setData({ mode: 'checkout' })
    } else {
      wx.showModal({
        title: '视觉校准', content: '测试遮挡与确认', showCancel: true,
        success: r => done(r.confirm === true ? 'confirmed' : r.cancel ? 'cancelled' : 'unknown'),
        fail: () => done('error')
      })
    }
  },
  closeMock() {
    this.data.events.push(['mock-cancel'])
    this.setData({ mode: '', status: '模拟已取消' })
  }
})

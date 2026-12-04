import { describe, expect, it } from 'vitest'
import type { DiscoveryBatchItem } from '../../shared/api/types'
import { discoverySourceOption, discoveryWechatHotKeywords, discoveryWechatKeywords, wechatSearchPath } from './DiscoveryGallery'

function entry(id: string, title: string, source = 'bilibili'): DiscoveryBatchItem {
  return { source, reason: '', carriedOver: false, item: { id, title } as DiscoveryBatchItem['item'] }
}

describe('公众号发现关键词', () => {
  it('按不同推荐标题的重复次数排序，排除订阅、隐藏项和重复内容', () => {
    const entries = [
      entry('1', 'Linux kernel and Linux security'),
      entry('2', 'Linux kernel security', 'youtube'),
      entry('3', 'Linux kernel', 'subscriptions'),
      entry('4', 'Linux kernel', 'douyin'),
      entry('1', 'Linux kernel and Linux security'),
    ]
    expect(discoveryWechatKeywords(entries, new Set(['4']))).toEqual(['kernel', 'linux', 'security'])
  })

  it('没有重复词时返回空列表，不把同一标题的重复算作热度', () => {
    expect(discoveryWechatKeywords([entry('1', 'Linux Linux'), entry('2', 'Python')])).toEqual([])
    expect(discoveryWechatKeywords([])).toEqual([])
  })

  it('合并相邻中文词，热词优先完整短语', () => {
    const entries = [entry('1', '人工智能应用观察'), entry('2', '人工智能实践复盘')]
    expect(discoveryWechatKeywords(entries)).toEqual(['人工智能'])
    expect(discoveryWechatHotKeywords(entries)).toEqual(['人工智能'])
  })

  it('没有重复词时用最近标题词生成热词，保证推荐流仍由近期内容驱动', () => {
    expect(discoveryWechatHotKeywords([entry('1', 'Linux security'), entry('2', 'Python')])).toEqual(['linux', 'security', 'python'])
    expect(discoveryWechatHotKeywords([entry('1', 'Linux Linux'), entry('2', 'Python')])).toEqual(['linux', 'python'])
    expect(discoveryWechatHotKeywords([])).toEqual([])
  })

  it('直接搜索无需 RSSHub，备选方式使用用户提供的实例', () => {
    expect(wechatSearchPath('direct', ' 人工智能 ', '')).toBe('/discovery/wechat/search?q=%E4%BA%BA%E5%B7%A5%E6%99%BA%E8%83%BD')
    expect(wechatSearchPath('rsshub', 'AI', 'https://rss.example/base')).toBe('/discovery/rss?q=https%3A%2F%2Frss.example%2Fbase%2Fwechat%2Fsogou%2FAI&page=1')
    expect(() => wechatSearchPath('rsshub', 'AI', '')).toThrow()
    expect(() => wechatSearchPath('direct', ' ', '')).toThrow()
  })

  it('公众号视图使用混合发现来源，其他来源仍按原筛选', () => {
    expect(discoverySourceOption('wechat')).toBe('')
    expect(discoverySourceOption('all')).toBe('')
    expect(discoverySourceOption('youtube')).toBe('youtube')
    expect(discoverySourceOption('zhihu')).toBe('zhihu')
  })
})

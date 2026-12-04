import { afterEach, expect, test, vi } from 'vitest'
import type { ContentItem } from '../api/types'
import { readFullContent } from './fullContent'

const item: ContentItem = { id: 'bilibili:dynamic:123', platform: 'bilibili', platformId: 'dynamic:123', kind: 'article', title: '完整内容', author: '作者', authorId: '', url: 'https://example.com/123', thumbnailUrl: '', description: '摘要', durationSeconds: 0, publishedAt: 0, partial: true }
const full = { ...item, partial: undefined, description: '完整正文', articleBlocks: [{ kind: 'paragraph', text: '完整正文' }] }
afterEach(() => vi.unstubAllGlobals())

test('projected recommendation reads full local data without fetching the platform', async () => {
  const fetch = vi.fn((url: string) => Promise.resolve(url.includes('/library/') ? new Response('{}', { status: 404 }) : Response.json(full)))
  vi.stubGlobal('fetch', fetch)
  expect(await readFullContent(item)).toEqual(full)
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/library/bilibili%3Adynamic%3A123', '/api/recommendations/bilibili/items/bilibili%3Adynamic%3A123'])
})

test('subscribed platform cards fall back to their full inbox copy', async () => {
  const fetch = vi.fn((url: string) => Promise.resolve(url.includes('/subscription-inbox/') ? Response.json(full) : new Response('{}', { status: 404 })))
  vi.stubGlobal('fetch', fetch)
  expect(await readFullContent(item)).toEqual(full)
  expect(fetch.mock.calls).toHaveLength(3)
})

test('full items require no additional reads and incomplete copies cannot be saved', async () => {
  const fetch = vi.fn(() => Promise.resolve(Response.json(item)))
  vi.stubGlobal('fetch', fetch)
  const complete = { ...item, partial: false }
  expect(await readFullContent(complete)).toBe(complete)
  expect(fetch).not.toHaveBeenCalled()
  await expect(readFullContent(item)).rejects.toThrow('本机完整内容暂不可用')
})

test('local read failures are not hidden by another fetch', async () => {
  const fetch = vi.fn(() => Promise.resolve(new Response('{}', { status: 503 })))
  vi.stubGlobal('fetch', fetch)
  await expect(readFullContent(item)).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(1)
})

test.each(['library', 'recommendations', 'subscription-inbox'])('rejects another item returned by %s', async source => {
  const fetch = vi.fn((url: string) => Promise.resolve(url.includes(`/api/${source}/`)
    ? Response.json({ ...full, id: 'bilibili:dynamic:456' })
    : new Response('{}', { status: 404 })))
  vi.stubGlobal('fetch', fetch)
  await expect(readFullContent(item)).rejects.toThrow('本机完整内容暂不可用')
  expect(fetch).toHaveBeenCalledTimes(['library', 'recommendations', 'subscription-inbox'].indexOf(source) + 1)
})

test('wechat history prefers saved content and otherwise refetches its original link', async () => {
  const history = { ...item, id: 'rss:old', platform: 'rss', platformId: 'old', url: 'https://mp.weixin.qq.com/s?__biz=abc&mid=1&idx=1&scene=2' }
  const restored = { ...history, id: 'rss:new', platformId: 'new', partial: false, articleBlocks: [{ kind: 'image', url: 'https://example.com/image' }] }
  const fetch = vi.fn((url: string) => Promise.resolve(url.includes('/library/') ? new Response('{}', { status: 404 }) : Response.json({ items: [restored] })))
  vi.stubGlobal('fetch', fetch)
  expect(await readFullContent(history)).toEqual({ ...restored, id: history.id, platformId: history.platformId })
  expect(fetch.mock.calls[1][0]).toBe('/api/discovery/wechat?q=' + encodeURIComponent(history.url))
  fetch.mockClear()
  fetch.mockImplementation(() => Promise.resolve(Response.json({ ...history, partial: false })))
  expect((await readFullContent(history)).partial).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('wechat search summaries do not pretend to refetch full text', async () => {
  const summary = { ...item, id: 'wechat:' + 'a'.repeat(32), platform: 'wechat', platformId: 'a'.repeat(32), url: 'https://weixin.sogou.com/link?url=abc' }
  const fetch = vi.fn(() => Promise.resolve(new Response('{}', { status: 404 })))
  vi.stubGlobal('fetch', fetch)
  await expect(readFullContent(summary)).rejects.toThrow('只有摘要')
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('zhihu history keeps its saved excerpt instead of inventing full text', async () => {
  const summary = { ...item, id: 'zhihu:answer:2067644531240079525', platform: 'zhihu', platformId: 'answer:2067644531240079525', url: 'https://www.zhihu.com/question/1/answer/2067644531240079525' }
  const fetch = vi.fn(() => Promise.resolve(new Response('{}', { status: 404 })))
  vi.stubGlobal('fetch', fetch)
  expect(await readFullContent(summary)).toBe(summary)
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('returns a complete saved copy without reading recommendations', async () => {
  const fetch = vi.fn(() => Promise.resolve(Response.json(full)))
  vi.stubGlobal('fetch', fetch)
  expect(await readFullContent(item)).toEqual(full)
  expect(fetch).toHaveBeenCalledTimes(1)
})

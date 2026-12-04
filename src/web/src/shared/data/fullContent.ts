import { APIError, request } from '../api/client'
import type { ContentItem } from '../api/types'

function requireFullContent(item: ContentItem, full: ContentItem): ContentItem {
  if (full.id !== item.id || full.partial) throw new Error('本机完整内容暂不可用，请返回来源重新获取。')
  return full
}

/** Read a projected card's full local copy without fetching the platform page. */
export async function readFullContent(item: ContentItem, signal?: AbortSignal): Promise<ContentItem> {
  if (!item.partial) return item
  try {
    return requireFullContent(item, await request<ContentItem>(`/library/${encodeURIComponent(item.id)}`, { signal }))
  } catch (cause) {
    if (!(cause instanceof APIError && cause.status === 404)) throw cause
  }
  let isWechat = false
  try {
    const url = new URL(item.url)
    isWechat = (item.platform === 'rss' || item.platform === 'wechat') && item.kind === 'article' && url.hostname.toLowerCase() === 'mp.weixin.qq.com' && (url.pathname === '/s' || url.pathname.startsWith('/s/'))
  } catch { /* Invalid history URLs cannot be fetched. */ }
  if (isWechat) {
    const feed = await request<{ items: ContentItem[] }>(`/discovery/wechat?q=${encodeURIComponent(item.url)}`, { signal })
    const full = feed.items[0]
    if (!full || full.platform !== 'rss' || full.kind !== 'article' || full.partial) throw new Error('公众号全文暂不可用，请返回来源重新获取。')
    // Legacy history used a hash of the entire URL; preserve its ID so saved
    // records and reader state continue to refer to the same item.
    return { ...full, id: item.id, platformId: item.platformId }
  }
  if (item.platform === 'zhihu' && item.kind === 'article') return item
  if (item.platform === 'wechat' && item.kind === 'article') throw new Error('这条公众号搜索结果只有摘要，请打开原内容或重新搜索。')
  let full: ContentItem
  if (['bilibili', 'youtube', 'linuxdo', 'xiaohongshu', 'xiaoyuzhou', 'douyin', 'huggingface'].includes(item.platform)) {
    try {
      full = await request<ContentItem>(`/recommendations/${encodeURIComponent(item.platform)}/items/${encodeURIComponent(item.id)}`, { signal })
    } catch (cause) {
      if (!(cause instanceof APIError && cause.status === 404)) throw cause
      full = await request<ContentItem>(`/subscription-inbox/${encodeURIComponent(item.id)}`, { signal })
    }
  } else {
    full = await request<ContentItem>(`/subscription-inbox/${encodeURIComponent(item.id)}`, { signal })
  }
  return requireFullContent(item, full)
}

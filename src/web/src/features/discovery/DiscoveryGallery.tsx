import { Button, Dialog, Input } from '../../components/ui'
import { AlertCircle, ArrowLeft, Edit3, LoaderCircle, LogIn, Plus, RefreshCw, SlidersHorizontal, Trash2, TvMinimal, X } from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { ContentItem, DiscoveryBatchItem, DiscoveryTopicRule, Feed } from '../../shared/api/types'
import { ModernGalleryCard } from '../../shared/ui/ModernGalleryCard'
import { CardCollection } from '../../shared/ui/CardCollection'
import { ViewportCard, ViewportCards } from '../../shared/ui/ViewportCards'
import { gallerySources } from './useGallery'
import type { GallerySource, useGallery } from './useGallery'
import './discovery.css'
import { request } from '../../shared/api/client'
import { useRecommendationExposure } from './useRecommendationExposure'
import { SkeletonGallery } from '../../shared/ui/SkeletonLoading'
import { openDesktopPlatformLogin, useCapabilities, type PlatformWebView } from '../../shared/api/desktop'
import { discoveryBottomState, discoveryReasonType, getDiscoverySourceLabel, readDiscoveryFilterState, updateDiscoveryFilterState, useDiscoveryBatch } from './useDiscoveryBatch'
import { useDiscoveryPagination } from './useDiscoveryPagination'
import { useDiscoveryTopics } from './useDiscoveryTopics'
import { feedbackMessage, type DiscoveryFeedbackTarget, type DiscoveryFeedbackType } from './discoveryFeedback'
import { PaperCard } from '../documents/PaperCard'
import { canPollPlatformVerification } from './discoveryVerification'

const labels: Record<GallerySource | 'wechat', string> = { wechat: '公众号', subscriptions: '我的订阅', bilibili: 'B站推荐', zhihu: '知乎推荐', youtube: 'YouTube 推荐', xiaohongshu: '小红书推荐', linuxdo: 'Linux.do 话题', xiaoyuzhou: '小宇宙发现', douyin: '抖音推荐', huggingface: 'HF 每日论文' }

const keywordStopWords = new Set('的 了 是 在 和 与 及 有 为 从 这 那 一个 一些 什么 怎么 如何 为什么 可以 我们 你们 他们 自己 今天 最新 推荐 分享 发现 视频 内容 文章 这个 这些 你 我 他 她 它 the and for with from this that are was how what why your you new about into its has have will not but all out our 一下 真的 没有 不是 还是 已经 可能 进行 以及 使用 通过 关于 时候'.split(' '))

type TitlePart = { text: string; index: number }
const isHan = (word: string) => /^\p{Script=Han}+$/u.test(word)
const usefulKeyword = (word: string) => word.length >= 2 && word.length <= 24 && !keywordStopWords.has(word) && /\p{L}/u.test(word)

function titleParts(title: string): TitlePart[] {
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : null
  if (segmenter) {
    return Array.from(segmenter.segment(title)).filter(part => part.isWordLike && usefulKeyword(part.segment)).map(part => ({ text: part.segment, index: part.index }))
  }
  return [...title.matchAll(/[\p{Script=Han}]{2,8}|[a-zA-Z][a-zA-Z0-9+#.-]{1,24}/gu)].filter(match => usefulKeyword(match[0])).map(match => ({ text: match[0], index: match.index ?? 0 }))
}

/** Words and adjacent Han phrases such as 人工 + 智能 -> 人工智能. */
function titleWords(title: string): string[] {
  const parts = titleParts(title)
  const words = new Set(parts.map(part => part.text))
  for (let index = 1; index < parts.length; index++) {
    const previous = parts[index - 1], current = parts[index]
    const phrase = previous.text + current.text
    if (isHan(previous.text) && isHan(current.text) && current.index === previous.index + previous.text.length && phrase.length <= 12) words.add(phrase)
  }
  return [...words]
}

/** Rank words repeated in different recommendation titles, not external popularity. */
export function discoveryWechatKeywords(entries: readonly DiscoveryBatchItem[], hidden: ReadonlySet<string> = new Set()): string[] {
  const counts = new Map<string, number>()
  const seen = new Set<string>()
  for (const { item, source } of entries) {
    if (source === 'subscriptions' || hidden.has(item.id) || seen.has(item.id)) continue
    seen.add(item.id)
    for (const word of titleWords(item.title?.toLocaleLowerCase() ?? '')) counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  const ranked = [...counts].filter(([, count]) => count >= 2).sort((a, b) => b[1] - a[1] || (isHan(a[0]) && isHan(b[0]) ? b[0].length - a[0].length : 0) || a[0].localeCompare(b[0], 'zh'))
  const selected: string[] = []
  for (const [word] of ranked) {
    if (selected.some(chosen => chosen.includes(word) || word.includes(chosen))) continue
    selected.push(word)
    if (selected.length >= 10) break
  }
  return selected
}

/**
 * Recent hot words for the WeChat stream. Repeated cross-platform words win;
 * when the batch is too small, fall back to the newest distinct title words so
 * the stream still comes from recent recommendations rather than a fixed list.
 */
export function discoveryWechatHotKeywords(entries: readonly DiscoveryBatchItem[], hidden: ReadonlySet<string> = new Set()): string[] {
  const repeated = discoveryWechatKeywords(entries, hidden)
  if (repeated.length) return repeated
  const fallback: string[] = []
  const seen = new Set<string>()
  for (const { item, source } of entries) {
    if (source === 'subscriptions' || hidden.has(item.id) || seen.has(item.id)) continue
    seen.add(item.id)
    const words = titleWords(item.title?.toLocaleLowerCase() ?? '').sort((a, b) => isHan(a) && isHan(b) ? b.length - a.length : 0)
    for (const word of words) {
      if (!fallback.includes(word)) fallback.push(word)
      if (fallback.length >= 4) return fallback
    }
  }
  return fallback
}

export function discoverySourceOption(platform: string): string {
  return platform === 'all' || platform === 'wechat' ? '' : platform
}

export function wechatSearchPath(mode: 'direct' | 'rsshub', query: string, instance: string): string {
  const keyword = query.trim()
  if (!keyword) throw new Error('请输入搜索关键词。')
  if (mode === 'direct') return `/discovery/wechat/search?q=${encodeURIComponent(keyword)}`
  let url: URL
  try { url = new URL(instance.trim()) } catch { throw new Error('请输入有效的 RSSHub 实例地址。') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('请输入有效的 RSSHub 实例地址。')
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/wechat/sogou/${encodeURIComponent(keyword)}`
  url.hash = ''
  return `/discovery/rss?q=${encodeURIComponent(url.toString())}&page=1`
}

const DiscoveryCard = memo(function DiscoveryCard({ entry, saved, pending, onRead, onSave, onCreator, onDownload, onFeedback }: {
  entry: DiscoveryBatchItem
  saved: boolean
  pending: boolean
  onRead: (item: ContentItem) => void
  onSave: (item: ContentItem) => void
  onCreator: (platform: string, authorID: string) => void
  onDownload: (item: ContentItem) => void
  onFeedback: (type: DiscoveryFeedbackType, target: DiscoveryFeedbackTarget, value: string, item: ContentItem) => void
}) {
  const { item, source, reason, carriedOver } = entry
  const card = item.paper
    ? <PaperCard item={item} saved={saved} pending={pending} onRead={onRead} onSave={onSave} />
    : <ModernGalleryCard discovery item={item} origin={getDiscoverySourceLabel(source, reason, carriedOver)} discoveryReason={reason} discoveryType={discoveryReasonType(source, reason, carriedOver)} saved={saved} pending={pending} onRead={onRead} onSave={onSave} onCreator={item.authorId ? value => onCreator(value.platform, value.authorId) : undefined} onDownload={onDownload} onFeedback={(type, target, value) => onFeedback(type, target, value, item)} />
  return <ViewportCard label={`阅读 ${item.title}`}>{card}</ViewportCard>
})

function DiscoveryTopicsDialog({ topics, error, onSave, onRemove, onClose }: {
  topics: DiscoveryTopicRule[]
  error: string
  onSave: (topic: DiscoveryTopicRule | null, name: string) => Promise<boolean>
  onRemove: (topic: DiscoveryTopicRule) => Promise<boolean>
  onClose: () => void
}) {
  const [editor, setEditor] = useState<{ topic: DiscoveryTopicRule | null } | null>(null)
  const [name, setName] = useState('')
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState('')
  const busy = saving || Boolean(removing)
  const edit = (topic: DiscoveryTopicRule | null) => { setName(topic?.name ?? ''); setEditor({ topic }) }
  const title = editor ? editor.topic ? '编辑主题' : '新增主题' : '管理主题'

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editor || busy || !name.trim()) return
    setSaving(true)
    try { if (await onSave(editor.topic, name.trim())) { setEditor(null); setQuery('') } }
    finally { setSaving(false) }
  }

  return <Dialog open className="discovery-topic-dialog" aria-labelledby="discovery-topic-dialog-title" onClose={onClose}>
    <div className="discovery-topic-dialog-heading">
      {editor && <Button variant="quiet" iconOnly type="button" className="icon-button" aria-label="返回主题列表" title="返回主题列表" disabled={busy} onClick={() => setEditor(null)}><ArrowLeft size={16}/></Button>}
      <h2 id="discovery-topic-dialog-title">{title}</h2>
      <Button variant="quiet" iconOnly type="button" className="icon-button" aria-label="关闭" title="关闭" onClick={onClose}><X size={18} /></Button>
    </div>
    {editor ? <form onSubmit={event => void submit(event)}>
      <label className="discovery-topic-dialog-field" htmlFor="discovery-topic-name">主题名称</label>
      <Input autoFocus id="discovery-topic-name" value={name} maxLength={60} autoComplete="off" onChange={event => setName(event.target.value)} />
      <div className="discovery-topic-dialog-actions">
        <Button variant="secondary" type="button" className="button button-secondary" disabled={busy} onClick={() => setEditor(null)}>取消</Button>
        <Button variant="primary" type="submit" className="button button-primary" disabled={busy || !name.trim()}>{saving && <LoaderCircle size={15} className="spin" />}{saving ? '保存中' : '保存主题'}</Button>
      </div>
    </form> : <>
      <div className="discovery-topic-manager-tools">
        <Input type="search" aria-label="搜索主题" placeholder="搜索主题" value={query} onChange={event => setQuery(event.target.value)}/>
        <Button variant="secondary" type="button" className="button button-secondary" disabled={busy} onClick={() => edit(null)}><Plus size={15}/>新增主题</Button>
      </div>
      <ul className="discovery-topic-manager-list" aria-label="主题列表">
        {topics.filter(topic => topic.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).map(topic => <li key={topic.id}>
          <span title={topic.name}>{topic.name}</span>
          <Button variant="quiet" iconOnly type="button" className="icon-button" aria-label={`编辑主题 ${topic.name}`} title="编辑主题" disabled={busy} onClick={() => edit(topic)}><Edit3 size={15}/></Button>
          <Button variant="quiet" iconOnly type="button" className="icon-button discovery-topic-remove" aria-label={`删除主题 ${topic.name}`} title="删除主题" disabled={busy} onClick={async () => { setRemoving(topic.id); try { await onRemove(topic) } finally { setRemoving('') } }}>{removing === topic.id ? <LoaderCircle size={15} className="spin"/> : <Trash2 size={15}/>}</Button>
        </li>)}
      </ul>
      {!topics.length && <p className="field-hint">还没有主题</p>}
      {topics.length > 0 && !topics.some(topic => topic.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) && <p className="field-hint">没有匹配的主题</p>}
    </>}
    {error && <p className="discovery-topic-dialog-error" role="alert">{error}</p>}
  </Dialog>
}

export function DiscoveryGallery({ active, query, onClearQuery, onQueryChange, notice, noticeError, gallery, savedIDs, pending, savingUnavailable, onSave, onRead, onDownload, onCreator, onSearch, onSubscriptions, onSettings, onBilibili, onRouteChange }: {
  active: boolean
  notice: string; noticeError: boolean
  query: string; onClearQuery: () => void; onQueryChange?: (query: string) => void
  gallery: ReturnType<typeof useGallery>; savedIDs: Set<string>; pending: Set<string>; savingUnavailable: boolean
  onSave: (item: ContentItem) => void; onRead: (item: ContentItem) => void; onDownload: (item: ContentItem) => void; onCreator: (platform: string, authorID: string) => void; onSearch: () => void; onSubscriptions: () => void; onSettings: () => void; onBilibili: () => void; onRouteChange?: (path: string) => void
}) {
  const capabilities = useCapabilities()
  const batchState = useDiscoveryBatch(active)
  const topicState = useDiscoveryTopics(active)
  const sentinel = useRef<HTMLDivElement>(null)
  const activeRef = useRef(active)
  activeRef.current = active
  const pollTimer = useRef<number | undefined>(undefined)
  const [platform, setPlatformState] = useState(() => readDiscoveryFilterState().platform)
  const [topic, setTopicState] = useState(() => readDiscoveryFilterState().topic)
  const [webViewPlatform, setWebViewPlatform] = useState<PlatformWebView | ''>('')
  const [webViewError, setWebViewError] = useState('')
  const [managingTopics, setManagingTopics] = useState(false)
  const [feedbackHidden, setFeedbackHidden] = useState(() => new Set<string>())
  const [undoFeedback, setUndoFeedback] = useState<{ id: string; itemID: string; message: string } | null>(null)
  const [feedbackError, setFeedbackError] = useState('')
  const [wechatSearchMode, setWechatSearchMode] = useState<'direct' | 'rsshub'>('direct')
  const [wechatInstance, setWechatInstance] = useState('')
  const [wechatQuery, setWechatQuery] = useState('')
  const [wechatManualOpen, setWechatManualOpen] = useState(false)
  const [wechatResults, setWechatResults] = useState<ContentItem[] | null>(null)
  const [wechatSearchedQuery, setWechatSearchedQuery] = useState('')
  const [wechatError, setWechatError] = useState('')
  const [wechatLoading, setWechatLoading] = useState(false)
  const [wechatHot, setWechatHot] = useState<{ loading: boolean; settled: boolean; keywords: string[]; entries: DiscoveryBatchItem[]; errors: string[] }>({ loading: false, settled: false, keywords: [], entries: [], errors: [] })
  const [wechatHotToken, setWechatHotToken] = useState(0)
  const wechatHotCache = useRef(new Map<string, { entries: DiscoveryBatchItem[]; errors: string[] }>())
  const wechatHotForce = useRef(false)
  async function searchWechat(event: FormEvent) {
    event.preventDefault()
    if (wechatLoading) return
    setWechatError(''); setWechatResults(null)
    try {
      const keyword = wechatQuery.trim()
      const path = wechatSearchPath(wechatSearchMode, keyword, wechatInstance)
      setWechatLoading(true)
      const feed = await request<Feed>(path)
      setWechatSearchedQuery(keyword); setWechatResults(feed.items)
    } catch (cause) { setWechatError(cause instanceof Error ? cause.message : '公众号搜索失败。') }
    finally { setWechatLoading(false) }
  }
  const sourceOptions: (GallerySource | 'wechat')[] = ['wechat', ...gallerySources.filter(source => source === 'subscriptions' || gallery.enabled?.[source] !== false)]
  const sourceStatus = batchState.batch?.sourceStatus ?? {}
  const wechatKeywords = useMemo(() => discoveryWechatKeywords(batchState.batch?.items ?? [], feedbackHidden), [batchState.batch?.items, feedbackHidden])
  const wechatHotKeywords = useMemo(() => wechatKeywords.slice(0, 3), [wechatKeywords])
  const wechatHotKey = wechatHotKeywords.join('\u0000')
  useEffect(() => {
    if (!active || platform !== 'wechat') {
      setWechatHot(current => current.loading ? { ...current, loading: false, settled: true } : current)
      return
    }
    if (!wechatHotKeywords.length) {
      setWechatHot({ loading: false, settled: true, keywords: [], entries: [], errors: [] })
      return
    }
    const cached = wechatHotCache.current.get(wechatHotKey)
    if (cached && !wechatHotForce.current) {
      setWechatHot({ loading: false, settled: true, keywords: wechatHotKeywords, ...cached })
      return
    }
    wechatHotForce.current = false
    const controller = new AbortController()
    setWechatHot({ loading: true, settled: false, keywords: wechatHotKeywords, entries: [], errors: [] })
    void (async () => {
      const results = await Promise.all(wechatHotKeywords.map(async keyword => {
        try {
          const feed = await request<Feed>(wechatSearchPath('direct', keyword, ''), { signal: controller.signal })
          return { keyword, items: feed.items, error: '' }
        } catch (cause) {
          return { keyword, items: [] as ContentItem[], error: `${keyword}：${cause instanceof Error ? cause.message : '搜索失败'}` }
        }
      }))
      if (controller.signal.aborted) return
      const entries: DiscoveryBatchItem[] = []
      const errors: string[] = []
      const seen = new Set<string>()
      for (const result of results) {
        if (result.error) errors.push(result.error)
        for (const item of result.items) {
          if (seen.has(item.id)) continue
          seen.add(item.id)
          entries.push({ item, source: 'wechat', reason: `近期热词「${result.keyword}」`, carriedOver: false })
        }
      }
      const result = { entries, errors }
      if (wechatHotCache.current.size >= 8) {
        const oldest = wechatHotCache.current.keys().next().value
        if (oldest) wechatHotCache.current.delete(oldest)
      }
      wechatHotCache.current.set(wechatHotKey, result)
      setWechatHot({ loading: false, settled: true, keywords: wechatHotKeywords, ...result })
    })()
    return () => controller.abort()
  }, [active, platform, wechatHotKey, wechatHotToken])
  function refreshWechatHot() {
    if (!wechatHotKey) return
    wechatHotCache.current.delete(wechatHotKey)
    wechatHotForce.current = true
    setWechatHotToken(value => value + 1)
  }
  const selectedEntries = useMemo(() => {
    const base = (batchState.batch?.items ?? []).filter(entry => {
      if (platform === 'all' || entry.source === platform) return true
      if (platform !== 'wechat' || entry.source !== 'subscriptions') return false
      try { return new URL(entry.item.url).hostname.toLowerCase() === 'mp.weixin.qq.com' } catch { return false }
    })
    if (platform !== 'wechat' || !wechatHot.entries.length) return base
    const seenIDs = new Set(base.map(entry => entry.item.id))
    const seenURLs = new Set(base.map(entry => entry.item.url).filter(Boolean))
    return [...wechatHot.entries.filter(entry => !seenIDs.has(entry.item.id) && !(entry.item.url && seenURLs.has(entry.item.url))), ...base]
  }, [batchState.batch?.items, platform, wechatHot.entries])
  const search = query.trim().toLocaleLowerCase()
  // Discovery is intentionally one mixed stream. Media type is metadata on a
  // card, not a second navigation system competing with sources and topics.
  const items = useMemo(() => selectedEntries.filter(({ item, reason }) => !feedbackHidden.has(item.id) && (!search || `${item.title} ${item.author} ${item.description} ${item.previewText || ''} ${item.platform} ${reason}`.toLocaleLowerCase().includes(search))), [selectedEntries, feedbackHidden, search])
  useRecommendationExposure(active, sentinel)
  const loading = batchState.loading || (platform === 'wechat' && wechatHot.loading)
  const errorCount = Object.values(sourceStatus).filter(status => status.status !== 'ok' && status.status !== 'disabled' && status.status !== 'loading').length
  const loadingCount = Object.values(sourceStatus).filter(status => status.status === 'loading').length
  const syncURL = (next: Partial<{ platform: string; topic: string; query: string }>) => {
    const params = new URLSearchParams()
    const values = { platform, topic, query, ...next }
    if (values.platform && values.platform !== 'all') params.set('platform', values.platform)
    if (values.topic) params.set('topic', values.topic)
    if (values.query.trim()) params.set('q', values.query.trim())
    onRouteChange?.(`/${params.toString() ? `?${params}` : ''}`)
  }
  const setPlatform = (value: string) => { setPlatformState(value); updateDiscoveryFilterState({ platform: value }); batchState.setOptions({ source: discoverySourceOption(value) }); syncURL({ platform: value }) }
  const setTopic = (value: string) => { setTopicState(value); updateDiscoveryFilterState({ topic: value }); batchState.setOptions({ topic: value }); syncURL({ topic: value }) }
  useEffect(() => {
    const sync = () => {
      if (location.pathname !== '/') return
      const params = new URLSearchParams(location.search)
      const nextPlatform = params.get('platform') ?? 'all', nextTopic = params.get('topic') ?? ''
      // Ignore the legacy media-type filter. Existing bookmarks still open the
      // same mixed feed instead of silently hiding most of the content.
      setPlatformState(nextPlatform); setTopicState(nextTopic); onQueryChange?.(params.get('q') ?? ''); updateDiscoveryFilterState({ kind: 'all', platform: nextPlatform, topic: nextTopic })
      const source = discoverySourceOption(nextPlatform)
      if (batchState.options.topic !== nextTopic || batchState.options.source !== source) batchState.setOptions({ topic: nextTopic, source })
    }
    sync(); window.addEventListener('popstate', sync); return () => window.removeEventListener('popstate', sync)
  }, [batchState.options.source, batchState.options.topic, batchState.setOptions, onQueryChange])

  useDiscoveryPagination(sentinel, {
    active, session: batchState.batch?.batchId, hasMore: batchState.hasMore,
    loading: batchState.loading, error: batchState.error, nextBatch: batchState.nextBatch,
  })

  useEffect(() => () => {
    if (pollTimer.current !== undefined) window.clearTimeout(pollTimer.current)
  }, [])
  useEffect(() => {
    if (active) return
    if (pollTimer.current !== undefined) window.clearTimeout(pollTimer.current)
    pollTimer.current = undefined
    setWebViewPlatform('')
  }, [active])

  async function verifyPlatform(source: PlatformWebView) {
    if (webViewPlatform) return
    setWebViewPlatform(source); setWebViewError('')
    try {
      const before = await request<{ platforms: Array<{ platform: string; configured: boolean; updatedAt: number }> }>('/settings/cookies')
      const previous = before.platforms.find(value => value.platform === source)
      await openDesktopPlatformLogin(source)
      let attempts = 0
      const poll = async () => {
        if (!canPollPlatformVerification(activeRef.current, attempts)) { setWebViewPlatform(''); return }
        attempts++
        try {
          const result = await request<{ platforms: Array<{ platform: string; configured: boolean; updatedAt: number }> }>('/settings/cookies')
          const state = result.platforms.find(value => value.platform === source)
          if (!activeRef.current) return
          if (state?.configured && (!previous?.configured || state.updatedAt > (previous.updatedAt ?? 0))) { setWebViewPlatform(''); batchState.retry(); return }
        } catch { /* The native window may still be completing its challenge. */ }
        if (activeRef.current) pollTimer.current = window.setTimeout(() => void poll(), 1500)
      }
      pollTimer.current = window.setTimeout(() => void poll(), 1500)
    } catch (cause) { setWebViewError(cause instanceof Error ? cause.message : '无法打开应用内登录窗口。'); setWebViewPlatform('') }
  }

  const saveTopic = (existing: DiscoveryTopicRule | null, name: string) => existing
    ? topicState.update(existing, name)
    : topicState.create(name)
  const removeTopic = async (existing: DiscoveryTopicRule) => {
    const removed = await topicState.remove(existing)
    if (removed && topic === existing.id) setTopic('')
    return removed
  }
  const openRecommendation = (item: ContentItem) => {
    if (['bilibili', 'zhihu', 'youtube', 'xiaohongshu', 'linuxdo', 'xiaoyuzhou', 'douyin', 'huggingface'].includes(item.platform)) void request(`/recommendations/${item.platform}/marks`, { method: 'PUT', keepalive: true, body: JSON.stringify({ contentId: item.id, opened: true }) }).catch(() => {})
    onRead(item)
  }
  // Cursor responses retain existing entry identities. Stable actions let the
  // memoized cards skip all old text/media work when only a new page arrives.
  const latestActions = useRef({ onRead: openRecommendation, onSave, onDownload, onCreator, onFeedback: sendFeedback })
  latestActions.current = { onRead: openRecommendation, onSave, onDownload, onCreator, onFeedback: sendFeedback }
  const cardActions = useMemo(() => ({
    onRead: (item: ContentItem) => latestActions.current.onRead(item),
    onSave: (item: ContentItem) => latestActions.current.onSave(item),
    onDownload: (item: ContentItem) => latestActions.current.onDownload(item),
    onCreator: (platform: string, authorID: string) => latestActions.current.onCreator(platform, authorID),
    onFeedback: (type: DiscoveryFeedbackType, target: DiscoveryFeedbackTarget, value: string, item: ContentItem) => { void latestActions.current.onFeedback(type, target, value, item) },
  }), [])
  async function sendFeedback(type: DiscoveryFeedbackType, target: DiscoveryFeedbackTarget, value: string, item: ContentItem) {
    try {
      setFeedbackError('')
      const saved = await request<{ id: string }>('/discovery/feedback', { method: 'POST', body: JSON.stringify({ type, target, value }) })
      if (type === 'hide') setFeedbackHidden(current => new Set(current).add(item.id))
      if (type === 'block_creator') setFeedbackHidden(current => new Set([...current, ...selectedEntries.filter(entry => (entry.item.authorId || entry.item.author) === value).map(entry => entry.item.id)]))
      setUndoFeedback({ id: saved.id, itemID: item.id, message: feedbackMessage(type) })
      if (type === 'more' || type === 'less' || type === 'block_creator') batchState.retry()
    } catch (cause) { setFeedbackError(cause instanceof Error ? cause.message : '发现反馈未能保存，请重试。') }
  }
  async function undoFeedbackAction() {
    if (!undoFeedback) return
    const current = undoFeedback
    try {
      await request(`/discovery/feedback/${encodeURIComponent(current.id)}`, { method: 'DELETE' })
      setFeedbackHidden(previous => { const next = new Set(previous); next.delete(current.itemID); return next })
      setUndoFeedback(null)
      batchState.retry()
    } catch (cause) { setFeedbackError(cause instanceof Error ? cause.message : '撤销失败，请到设置中重试。') }
  }

  return <>
    <div className="discovery-toolbar discovery-home-toolbar">
      <div className="discovery-heading"><h1>发现</h1></div>
      <div className="discovery-toolbar-actions">
        <span className="content-count">{items.length} 条内容</span>
        <Button variant="quiet" iconOnly type="button" className="icon-button" aria-label="管理主题" title="管理主题" onClick={() => setManagingTopics(true)}><SlidersHorizontal size={18}/></Button>
        {(errorCount > 0 || loadingCount > 0) && <details className="gallery-errors-summary"><summary aria-label={`${errorCount} 个来源异常${loadingCount ? `，${loadingCount} 个来源加载中` : ''}`} title="来源状态"><AlertCircle size={14} /><span>{errorCount > 0 ? `${errorCount} 个来源异常` : `${loadingCount} 个来源加载中`}</span></summary><div className="gallery-errors-popover">{Object.entries(sourceStatus).filter(([, status]) => status.status !== 'ok' && status.status !== 'disabled').map(([source, status]) => <div key={source}><strong>{labels[source as GallerySource] ?? source}</strong><p role={status.status === 'loading' ? 'status' : 'alert'}>{status.message || (status.status === 'loading' ? '正在加载，继续下滑后会补充此来源。' : status.status === 'unavailable' ? '来源暂不可用，已保留其他来源内容。' : '来源获取失败，已保留其他来源内容。')}</p>{capabilities.platformWebViewLogin && status.requiresVerification && (source === 'linuxdo' || source === 'douyin') && <Button variant="quiet" className="text-button" disabled={Boolean(webViewPlatform)} onClick={() => void verifyPlatform(source as PlatformWebView)}>{webViewPlatform === source ? <LoaderCircle size={14} className="spin" /> : <LogIn size={14} />}{webViewPlatform === source ? '正在打开' : '重新验证'}</Button>}</div>)}{webViewError && <p className="gallery-errors-feedback" role="alert">{webViewError}</p>}<a className="text-button gallery-health-link" href="/subscriptions#health">管理来源健康</a></div></details>}
        <Button variant="quiet" iconOnly type="button" className="icon-button" aria-label="打开B站专区" title="打开B站专区" onClick={onBilibili}><TvMinimal size={18} /></Button>
        <Button variant="quiet" iconOnly type="button" className="icon-button" aria-label="刷新发现内容" title="刷新发现内容" disabled={loading} onClick={batchState.retry}>{loading ? <LoaderCircle size={18} className="spin" /> : <RefreshCw size={18} />}</Button>
      </div>
      <div className="discovery-filter-rail" role="group" aria-label="发现内容来源与主题" tabIndex={0}>
        <div className="discovery-platforms" role="group" aria-label="内容来源"><Button variant="quiet" type="button" aria-pressed={platform === 'all'} onClick={() => setPlatform('all')}>全部</Button>{sourceOptions.map(source => <Button variant="quiet" key={source} type="button" data-platform={source} aria-pressed={platform === source} onClick={() => setPlatform(platform === source ? 'all' : source)}><span className="platform-dot" aria-hidden="true" />{labels[source]}</Button>)}</div>
        <div className="discovery-topics" role="group" aria-label="主题筛选"><Button variant="quiet" type="button" aria-pressed={!topic} onClick={() => setTopic('')}>全部主题</Button>{topicState.topics.map(value => <Button variant="quiet" type="button" key={value.id} aria-pressed={topic === value.id} onClick={() => setTopic(value.id)}>{value.name}</Button>)}</div>
      </div>
    </div>
    {managingTopics && <DiscoveryTopicsDialog topics={topicState.topics} error={topicState.error} onSave={saveTopic} onRemove={removeTopic} onClose={() => setManagingTopics(false)} />}
    {topicState.error && !managingTopics && <p className="inline-feedback" role="alert">{topicState.error}<Button variant="quiet" type="button" className="text-button" onClick={() => void topicState.reload()}>重试</Button></p>}
    {batchState.optionsStale && <p className="discovery-new-content" role="status">有新内容，点击刷新<Button variant="quiet" type="button" className="text-button" onClick={batchState.retry}>刷新</Button></p>}
    {undoFeedback && <p className="inline-feedback collection-save-feedback" role="status">{undoFeedback.message}<Button variant="quiet" type="button" className="text-button" onClick={() => void undoFeedbackAction()}>撤销</Button></p>}
    {feedbackError && <p className="inline-feedback" role="alert">{feedbackError}</p>}
    {notice && <p className="inline-feedback collection-save-feedback" role={noticeError ? 'alert' : 'status'}>{notice}</p>}
    {savingUnavailable && <p className="field-hint" role="status">资料库暂不可用，收藏操作等待重新连接。</p>}
    {platform === 'wechat' && <section className="discovery-feed-search" aria-label="公众号热词推荐与搜索">
      <div className="discovery-wechat-keywords">
        <div className="discovery-wechat-keywords-heading">
          <strong>近期关键热词</strong>
          <Button variant="quiet" type="button" className="text-button" onClick={refreshWechatHot} disabled={wechatHot.loading || !wechatHotKeywords.length}>{wechatHot.loading ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}{wechatHot.loading ? '搜索中' : '重新搜索热词'}</Button>
        </div>
        <p className="field-hint">从当前主题下最近加载的跨平台推荐标题中提取，进入公众号时自动用搜狗微信搜索生成下方推荐流；只发送关键词，不发送标题或账号。</p>
        {wechatKeywords.length ? <div className="discovery-wechat-keyword-list" aria-label="近期关键热词">{wechatKeywords.map(keyword => <Button key={keyword} variant="quiet" type="button" onClick={() => { setWechatQuery(keyword); setWechatManualOpen(true) }}>{keyword}</Button>)}</div> : <p className="field-hint" role="status">{loading ? '正在加载发现内容…' : '当前推荐内容还不足以提取热词，先刷新发现内容，或在下方定向搜索。'}</p>}
        {wechatHot.loading && <p className="field-hint" role="status">正在搜索{wechatHot.keywords.map(keyword => `「${keyword}」`).join('、')}…</p>}
        {wechatHot.settled && !wechatHot.loading && wechatHot.keywords.length > 0 && <p className="field-hint" role="status">近期热词搜索生成 {wechatHot.entries.length} 条公众号推荐。</p>}
        {wechatHot.settled && wechatHot.errors.length > 0 && <p className="discovery-wechat-error" role="alert">部分热词搜索失败：{wechatHot.errors.join('；')}{wechatHot.entries.length === 0 && <Button variant="quiet" type="button" className="text-button" onClick={refreshWechatHot} disabled={!wechatHotKeywords.length}>重试</Button>}</p>}
      </div>
      <details className="discovery-wechat-manual" open={wechatManualOpen} onToggle={event => setWechatManualOpen(event.currentTarget.open)}>
        <summary>按关键词定向搜索</summary>
        <form onSubmit={event => void searchWechat(event)}>
          <label>搜索方式<select aria-label="搜索方式" value={wechatSearchMode} onChange={event => setWechatSearchMode(event.target.value as 'direct' | 'rsshub')}><option value="direct">直接搜索搜狗微信</option><option value="rsshub">使用 RSSHub 实例</option></select></label>
          {wechatSearchMode === 'rsshub' && <label>RSSHub 实例地址<Input aria-label="RSSHub 实例地址" placeholder="https://你的 RSSHub 地址" value={wechatInstance} onChange={event => setWechatInstance(event.target.value)} required /></label>}
          <label>公众号或文章关键词<Input aria-label="公众号或文章关键词" value={wechatQuery} onChange={event => setWechatQuery(event.target.value)} required maxLength={200} /></label>
          <Button variant="secondary" type="submit" disabled={wechatLoading}>{wechatLoading ? '搜索中…' : '搜索公众号文章'}</Button>
        </form>
        <p className="field-hint">仅在提交时向搜狗发送关键词；使用 RSSHub 时，关键词也会发送给所填实例。搜索仅返回首页，可能受验证或限流影响，结果不保证属于同一公众号，直接搜索仅提供摘要。</p>
        {wechatError && <p role="alert">搜索失败：{wechatError}</p>}
        {wechatResults && <><p role="status">“{wechatSearchedQuery}”的搜狗搜索结果：{wechatResults.length} 条{wechatResults.length === 0 ? '，请尝试其他关键词或实例。' : ''}</p><CardCollection masonry rowGap={20} data-media="all" className="mixed-gallery" aria-label="公众号搜索结果">{wechatResults.map(item => <ModernGalleryCard key={item.id} item={item} origin="搜狗搜索" saved={savedIDs.has(item.id)} pending={savingUnavailable || pending.has(item.id)} onRead={onRead} onSave={onSave} onDownload={onDownload} />)}</CardCollection></>}
      </details>
      <p className="field-hint">下方推荐流还会合并已订阅的公众号 RSS / Atom 文章，覆盖范围、更新时效与正文取决于服务。<Button variant="quiet" type="button" className="text-button" onClick={onSubscriptions}>添加公众号订阅</Button></p>
    </section>}
    {search && <p className="discovery-search-result" role="status">当前已加载内容中找到 {items.length} 条结果<Button variant="quiet" type="button" className="text-button" onClick={onClearQuery}>清除搜索</Button></p>}
    {items.length > 0 ? <ViewportCards enabled={items.length > 120}><CardCollection masonry rowGap={20} data-media="all" className="mixed-gallery" aria-label="发现内容">{items.map(entry => <DiscoveryCard key={entry.item.id} entry={entry} saved={savedIDs.has(entry.item.id)} pending={savingUnavailable || pending.has(entry.item.id)} {...cardActions} />)}</CardCollection></ViewportCards> : loading ? <SkeletonGallery count={8} /> : search ? <section className="empty-state"><h2>没有找到匹配的内容</h2><p>试试其他关键词，或清除搜索查看当前内容。</p><Button variant="secondary" type="button" className="button button-secondary" onClick={onClearQuery}>查看全部内容</Button></section> : platform === 'wechat' ? <section className="empty-state"><h2>{wechatHot.loading ? '正在生成公众号推荐' : '暂未生成公众号推荐'}</h2><p>{wechatHotKeywords.length ? '近期热词搜索暂未返回结果，可重试热词搜索，或使用定向搜索。' : '当前推荐内容还不足以提取热词。刷新发现内容，或按关键词定向搜索公众号文章。'}</p><div className="empty-state-actions">{wechatHotKeywords.length ? <Button variant="primary" type="button" onClick={refreshWechatHot} disabled={wechatHot.loading}>{wechatHot.loading ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}重新搜索热词</Button> : <Button variant="primary" type="button" onClick={batchState.retry} disabled={batchState.loading}>刷新发现内容</Button>}<Button variant="secondary" type="button" onClick={onSubscriptions}>管理订阅</Button></div></section> : <section className="empty-state"><h2>还没有可浏览的推荐</h2><p>添加链接开始阅读，或连接平台和订阅来获取个性化内容。</p><div className="empty-state-actions"><Button variant="primary" className="button button-primary" onClick={onSearch}>添加内容</Button><Button variant="secondary" className="button button-secondary" onClick={onSettings}>连接平台</Button><Button variant="quiet" className="text-button" onClick={onSubscriptions}>管理订阅</Button></div></section>}
    <div ref={sentinel} className="gallery-load-more discovery-feed-status" aria-live="polite">{(() => {
      const state = discoveryBottomState(batchState.error, loading, batchState.batch, items.length)
      if (state.kind === 'error') return <><span role="alert">{state.message}</span><Button variant="secondary" className="button button-secondary" onClick={batchState.retry}><RefreshCw size={15} />重试</Button></>
      if (state.kind === 'loading') return <><LoaderCircle size={15} className="spin" />正在加载更多…</>
      if (state.kind === 'more') return <Button variant="quiet" type="button" className="text-button" onClick={batchState.nextBatch}>加载更多</Button>
      if (state.kind === 'filtered') return <span>{state.message}</span>
      if (state.kind === 'ended') return <><span>{state.message}</span><Button variant="secondary" className="button button-secondary" onClick={batchState.retry}><RefreshCw size={15} />刷新</Button></>
      return null
    })()}</div>
  </>
}

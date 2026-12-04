import { Captions, Maximize, Minimize, Pause, PictureInPicture2, Play, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'

const clock = (seconds: number) => {
  const value = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(value / 3600)
  return `${hours ? `${hours}:` : ''}${hours ? String(Math.floor(value / 60) % 60).padStart(2, '0') : Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`
}

export function VideoControls({ media, identity }: { media: RefObject<HTMLVideoElement | null>; identity: string }) {
  const [state, setState] = useState({ time: 0, duration: 0, playing: false, muted: false, volume: 1, rate: 1, captions: false, hasCaptions: false, fullscreen: false })
  const [error, setError] = useState('')
  const [hidden, setHidden] = useState(false)
  const controls = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = media.current
    const stage = node?.parentElement
    const bar = controls.current
    if (!node || !stage || !bar) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const cancel = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined }
    const show = () => {
      cancel()
      setHidden(false)
      if (state.playing && !error) timer = setTimeout(() => {
        if (!bar.contains(document.activeElement)) setHidden(true)
      }, 3000)
    }
    const focusOut = (event: FocusEvent) => {
      if (!bar.contains(event.relatedTarget as Node | null)) show()
    }
    stage.addEventListener('pointermove', show)
    stage.addEventListener('pointerdown', show)
    stage.addEventListener('keydown', show)
    stage.addEventListener('focusin', show)
    bar.addEventListener('focusout', focusOut)
    document.addEventListener('fullscreenchange', show)
    show()
    return () => {
      cancel()
      stage.removeEventListener('pointermove', show)
      stage.removeEventListener('pointerdown', show)
      stage.removeEventListener('keydown', show)
      stage.removeEventListener('focusin', show)
      bar.removeEventListener('focusout', focusOut)
      document.removeEventListener('fullscreenchange', show)
    }
  }, [media, identity, state.playing, error])
  useEffect(() => {
    const node = media.current
    if (!node) return
    const sync = () => setState({ time: Number.isFinite(node.currentTime) ? node.currentTime : 0, duration: Number.isFinite(node.duration) ? node.duration : 0, playing: !node.paused && !node.ended, muted: node.muted, volume: node.volume, rate: node.playbackRate, captions: Array.from(node.textTracks).some(track => track.mode === 'showing'), hasCaptions: node.textTracks.length > 0, fullscreen: document.fullscreenElement === node.parentElement })
    const events = ['timeupdate', 'durationchange', 'loadedmetadata', 'play', 'pause', 'ended', 'volumechange', 'ratechange', 'seeked', 'emptied']
    events.forEach(event => node.addEventListener(event, sync))
    node.textTracks.addEventListener('addtrack', sync)
    node.textTracks.addEventListener('removetrack', sync)
    node.textTracks.addEventListener('change', sync)
    document.addEventListener('fullscreenchange', sync)
    setError(''); sync()
    return () => { events.forEach(event => node.removeEventListener(event, sync)); node.textTracks.removeEventListener('addtrack', sync); node.textTracks.removeEventListener('removetrack', sync); node.textTracks.removeEventListener('change', sync); document.removeEventListener('fullscreenchange', sync) }
  }, [media, identity])
  const toggle = async () => {
    const node = media.current
    if (!node) return
    setError('')
    if (!node.paused) node.pause()
    else try { await node.play() } catch { setError('播放未能开始，请重试。') }
  }
  const fullscreen = async () => {
    const stage = media.current?.parentElement
    try {
      if (document.fullscreenElement === stage) await document.exitFullscreen()
      else if (stage?.requestFullscreen) await stage.requestFullscreen()
      else if (media.current && 'webkitEnterFullscreen' in media.current) (media.current as HTMLVideoElement & { webkitEnterFullscreen: () => void }).webkitEnterFullscreen()
      else setError('当前浏览器不支持全屏播放。')
    } catch { setError('无法进入全屏，请重试。') }
  }
  return <div ref={controls} className={`video-controls${hidden ? ' video-controls-hidden' : ''}`} role="group" aria-label="视频播放控制">
    <input className="video-progress" type="range" aria-label="视频播放进度" aria-valuetext={`${clock(state.time)} / ${clock(state.duration)}`} min={0} max={state.duration || 1} step={0.1} value={Math.min(state.time, state.duration || 1)} disabled={!state.duration} onChange={event => { if (media.current) { const time = Number(event.target.value); media.current.currentTime = time; setState(current => ({ ...current, time })) } }} onKeyDown={event => { const node = media.current; if (!node || !state.duration) return; const target = event.key === 'Home' ? 0 : event.key === 'End' ? state.duration : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? node.currentTime + 5 : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? node.currentTime - 5 : null; if (target !== null) { event.preventDefault(); const time = Math.max(0, Math.min(state.duration, target)); node.currentTime = time; setState(current => ({ ...current, time })) } }}/>
    <div className="video-control-row">
      <button type="button" className="video-control-button video-play" aria-label={state.playing ? '暂停视频' : '播放视频'} title={state.playing ? '暂停' : '播放'} onClick={() => void toggle()}>{state.playing ? <Pause size={18}/> : <Play size={18}/>}</button>
      <span className="video-time" aria-hidden="true">{clock(state.time)} / {clock(state.duration)}</span>
      <div className="video-control-spacer" />
      <button type="button" className="video-control-button" aria-label={state.muted || !state.volume ? '打开视频声音' : '静音视频'} title={state.muted || !state.volume ? '打开声音' : '静音'} onClick={() => { if (media.current) { if (media.current.muted || media.current.volume === 0) { if (media.current.volume === 0) media.current.volume = 1; media.current.muted = false } else media.current.muted = true } }}>{state.muted || !state.volume ? <VolumeX size={18}/> : <Volume2 size={18}/>}</button>
      <input className="video-volume" type="range" aria-label="视频音量" min={0} max={1} step={0.05} value={state.muted ? 0 : state.volume} onChange={event => { if (media.current) { media.current.volume = Number(event.target.value); media.current.muted = false } }}/>
      <button type="button" className="video-control-button video-rate" aria-label={`播放速度 ${state.rate} 倍`} title="切换播放速度" onClick={() => { const rates = [1, 1.25, 1.5, 1.75, 2]; if (media.current) media.current.playbackRate = rates[(rates.indexOf(state.rate) + 1) % rates.length] }}>{state.rate}×</button>
      {state.hasCaptions && <button type="button" className="video-control-button" aria-label="字幕" aria-pressed={state.captions} title={state.captions ? '关闭字幕' : '显示字幕'} onClick={() => { const tracks = media.current?.textTracks; if (tracks) Array.from(tracks).forEach((track, index) => { track.mode = !state.captions && index === 0 ? 'showing' : 'disabled' }) }}><Captions size={18}/></button>}
      {document.pictureInPictureEnabled && <button type="button" className="video-control-button video-pip" aria-label="切换画中画" title="切换画中画" onClick={() => { const node = media.current; if (!node) return; void (document.pictureInPictureElement === node ? document.exitPictureInPicture() : node.requestPictureInPicture()).catch(() => setError('无法切换画中画，请重试。')) }}><PictureInPicture2 size={18}/></button>}
      <button type="button" className="video-control-button" aria-label={state.fullscreen ? '退出全屏' : '全屏播放'} title={state.fullscreen ? '退出全屏' : '全屏播放'} onClick={() => void fullscreen()}>{state.fullscreen ? <Minimize size={18}/> : <Maximize size={18}/>}</button>
    </div>
    {error && <p className="video-control-error" role="alert">{error}</p>}
  </div>
}

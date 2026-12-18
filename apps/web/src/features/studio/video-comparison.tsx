import { useRef, useState, type ReactNode } from 'react';
import { Columns2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function VideoComparison({
  source,
  output,
  children,
}: {
  source: string;
  output: string;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(Boolean(source));
  const [linked, setLinked] = useState(true);
  const [failed, setFailed] = useState(false);
  const [outputFailed, setOutputFailed] = useState(false);
  const original = useRef<HTMLVideoElement>(null);
  const result = useRef<HTMLVideoElement>(null);
  const sync = open && linked && !failed && !outputFailed;

  // The output owns the timeline. A shorter reference holds its last frame.
  function align(force = false, enabled = sync) {
    const reference = original.current,
      outputVideo = result.current;
    if (
      !enabled ||
      !reference ||
      !outputVideo ||
      !reference.readyState ||
      !Number.isFinite(reference.duration)
    )
      return;
    const time = Math.min(outputVideo.currentTime, reference.duration);
    if (force || Math.abs(reference.currentTime - time) > 0.25)
      reference.currentTime = time;
    reference.playbackRate = outputVideo.playbackRate;
    if (
      outputVideo.paused ||
      outputVideo.seeking ||
      outputVideo.readyState < 3 ||
      time >= reference.duration
    )
      reference.pause();
    else if (reference.paused)
      void reference.play().catch((error) => {
        if (error.name !== 'AbortError' && original.current === reference)
          setLinked(false);
      });
  }
  function pauseReference() {
    if (sync) original.current?.pause();
  }
  const style =
    'w-full rounded-md bg-black object-contain ' +
    (open ? 'h-[min(32svh,360px)] sm:h-[min(46svh,420px)]' : 'max-h-[420px]');
  return (
    <div
      className={
        children && !open
          ? 'grid gap-3 md:grid-cols-[minmax(0,1fr)_280px]'
          : 'space-y-3'
      }
    >
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!source}
            aria-expanded={open}
            onClick={() => {
              original.current?.pause();
              setFailed(false);
              setOpen(!open);
            }}
          >
            <Columns2 className="size-4" />
            {open ? '收起参考视频' : '对比参考视频'}
          </Button>
          {!source && <span>暂无参考视频</span>}
          {open && !failed && !outputFailed && (
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                className="accent-primary"
                checked={linked}
                onChange={() => {
                  result.current?.pause();
                  original.current?.pause();
                  if (!linked) align(true, true);
                  setLinked(!linked);
                }}
              />
              同步播放
            </label>
          )}
          {sync && (
            <span className="text-muted-foreground">
              用成片控制播放和进度，参考视频静音
            </span>
          )}
        </div>
        <div className={open ? 'grid gap-3 sm:grid-cols-2' : ''}>
          {open && (
            <div className="min-w-0 space-y-1 text-xs font-medium">
              <p>参考视频</p>
              {failed ? (
                <p role="alert" className="text-status-warning-fg">
                  参考视频加载失败，请收起后重新展开。
                </p>
              ) : (
                <video
                  aria-label="参考视频"
                  className={style}
                  ref={original}
                  src={source}
                  playsInline
                  preload="auto"
                  controls={!sync}
                  muted={sync}
                  onLoadedMetadata={() => align(true)}
                  onError={() => setFailed(true)}
                />
              )}
            </div>
          )}
          <div className="min-w-0 space-y-1 text-xs font-medium">
            {open && <p>成片</p>}
            <video
              aria-label="成片"
              className={style}
              ref={result}
              src={output}
              playsInline
              controls
              onPlaying={() => align(true)}
              onPause={() => {
                pauseReference();
                align(true);
              }}
              onWaiting={pauseReference}
              onSeeking={() => align(true)}
              onSeeked={() => align(true)}
              onTimeUpdate={() => align()}
              onRateChange={() => align()}
              onError={() => {
                pauseReference();
                setOutputFailed(true);
              }}
            />
            {outputFailed && (
              <p role="alert" className="text-status-warning-fg">
                成片加载失败，请刷新后重试。
              </p>
            )}
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}

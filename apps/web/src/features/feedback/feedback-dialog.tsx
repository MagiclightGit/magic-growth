import { useState } from 'react';
import { useLocation } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { ImagePlus, MessageSquarePlus, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  FEEDBACK_ALLOWED_MIME,
  FEEDBACK_MAX_IMAGE_BYTES,
  FEEDBACK_MAX_IMAGES,
  FEEDBACK_MAX_TEXT,
  FEEDBACK_MAX_TOTAL_BYTES,
  feedbackInput,
  formatZodError,
} from '@guangmo/contracts';
import { post } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

interface PendingImage {
  name: string;
  mimeType: (typeof FEEDBACK_ALLOWED_MIME)[number];
  sizeBytes: number;
  dataUrl: string;
}

export function FeedbackTrigger() {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [images, setImages] = useState<PendingImage[]>([]);
  const [error, setError] = useState('');

  const submit = useMutation({
    mutationFn: () =>
      post('/feedback', {
        text,
        page: location.pathname.slice(0, 60),
        images: images.map((img) => ({
          mimeType: img.mimeType,
          sizeBytes: img.sizeBytes,
          dataBase64: img.dataUrl,
        })),
      }),
    onSuccess: () => {
      setOpen(false);
      setText('');
      setImages([]);
      setError('');
      toast.success('体验反馈已提交，感谢反馈');
    },
    onError: (err) => toast.error(err.message),
  });

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    setError('');
    const next = [...images];
    for (const file of Array.from(files)) {
      if (next.length >= FEEDBACK_MAX_IMAGES) {
        setError(`最多上传 ${FEEDBACK_MAX_IMAGES} 张截图`);
        break;
      }
      if (
        !FEEDBACK_ALLOWED_MIME.includes(
          file.type as (typeof FEEDBACK_ALLOWED_MIME)[number],
        )
      ) {
        setError('仅支持 PNG、JPEG、WebP 格式截图');
        continue;
      }
      if (file.size > FEEDBACK_MAX_IMAGE_BYTES) {
        setError(`截图「${file.name}」超过 2MB 限制`);
        continue;
      }
      const total =
        next.reduce((sum, item) => sum + item.sizeBytes, 0) + file.size;
      if (total > FEEDBACK_MAX_TOTAL_BYTES) {
        setError('截图总大小不能超过 7MB');
        break;
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('读取图片失败'));
        reader.readAsDataURL(file);
      });
      next.push({
        name: file.name,
        mimeType: file.type as (typeof FEEDBACK_ALLOWED_MIME)[number],
        sizeBytes: file.size,
        dataUrl,
      });
    }
    setImages(next);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setError('');
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-1.5">
          <MessageSquarePlus className="size-3.5" />
          <span className="hidden sm:inline">体验反馈</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>提交体验反馈</DialogTitle>
          <DialogDescription>
            记录使用问题或功能建议，可附最多 3 张截图（单张 ≤
            2MB，仅管理员可见）。
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const parsed = feedbackInput.safeParse({
              text,
              page: location.pathname.slice(0, 60),
              images: images.map((img) => ({
                mimeType: img.mimeType,
                sizeBytes: img.sizeBytes,
                dataBase64: img.dataUrl,
              })),
            });
            if (!parsed.success) {
              const formatted = formatZodError(parsed.error);
              setError(formatted.message);
              toast.error(formatted.message);
              return;
            }
            setError('');
            submit.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="feedback-text">
              反馈内容 <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="feedback-text"
              rows={5}
              value={text}
              maxLength={FEEDBACK_MAX_TEXT}
              placeholder="请描述所在页面、操作步骤与期望效果"
              onChange={(event) => {
                setText(event.target.value);
                if (error) setError('');
              }}
            />
            <p className="text-right text-[11px] tabular-nums text-muted-foreground">
              当前页面：{location.pathname} · {text.length}/{FEEDBACK_MAX_TEXT}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="feedback-images">截图附件（可选，最多 3 张）</Label>
            <label
              htmlFor="feedback-images"
              className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed px-3 py-2.5 text-xs text-muted-foreground transition-colors hover:bg-accent/40"
            >
              <ImagePlus className="size-4" />
              选择 PNG / JPEG / WebP 截图
              <input
                id="feedback-images"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className="sr-only"
                onChange={(event) => {
                  void handleFiles(event.target.files);
                  event.target.value = '';
                }}
              />
            </label>
            {images.length > 0 && (
              <div className="grid grid-cols-3 gap-2">
                {images.map((img, index) => (
                  <div
                    key={index}
                    className="relative overflow-hidden rounded-md border bg-muted/30"
                  >
                    <img
                      src={img.dataUrl}
                      alt={img.name}
                      className="h-20 w-full object-cover"
                    />
                    <button
                      type="button"
                      aria-label={`移除 ${img.name}`}
                      className="absolute top-1 right-1 rounded-full bg-background/90 p-0.5 text-foreground shadow"
                      onClick={() =>
                        setImages(images.filter((_, i) => i !== index))
                      }
                    >
                      <X className="size-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={submit.isPending}
              onClick={() => setOpen(false)}
            >
              取消
            </Button>
            <Button disabled={submit.isPending}>
              {submit.isPending ? '提交中…' : '提交反馈'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, Check, Crop, Loader2, SlidersHorizontal, Upload, X } from "lucide-react";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { useFontClass, useI18n } from "@/lib/i18n";

const MAX_BYTES = 8 * 1024 * 1024;
const MIN_WIDTH = 1200;
const MIN_HEIGHT = 900;
const MAX_WIDTH = 6000;
const MAX_HEIGHT = 4500;
const TARGET_RATIO = 4 / 3;
const RATIO_TOLERANCE = 0.015;
const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];

const fileSchema = z.object({
  size: z.number().max(MAX_BYTES, "Image must be 8 MB or smaller"),
  type: z.string().refine((t) => ACCEPTED.includes(t), "Use JPG, PNG, or WebP"),
});

interface Props {
  equipmentId: string;
  onUploaded: (publicUrl: string) => void | Promise<void>;
}

type PreviewFile = {
  file: File;
  url: string;
  width: number;
  height: number;
};

type Status =
  | { state: "idle" }
  | { state: "preview" }
  | { state: "processing" }
  | { state: "processed" }
  | { state: "uploading" }
  | { state: "success"; url: string }
  | { state: "error"; message: string };

function formatBytes(bytes: number) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function validateDimensions(width: number, height: number) {
  if (width < MIN_WIDTH || height < MIN_HEIGHT) {
    return `Image is ${width}×${height}px. Use at least ${MIN_WIDTH}×${MIN_HEIGHT}px.`;
  }
  if (width > MAX_WIDTH || height > MAX_HEIGHT) {
    return `Image is ${width}×${height}px. Use no more than ${MAX_WIDTH}×${MAX_HEIGHT}px.`;
  }
  if (Math.abs(width / height - TARGET_RATIO) > RATIO_TOLERANCE) {
    return `Image aspect must be exactly 4:3. Current size is ${width}×${height}px.`;
  }
  return null;
}

async function readImage(file: File) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.decoding = "async";
  const loaded = new Promise<PreviewFile>((resolve, reject) => {
    img.onload = () => resolve({ file, url, width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error("Could not read this image. Try another JPG, PNG, or WebP."));
  });
  img.src = url;
  try {
    return await loaded;
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

async function cleanupImage(preview: PreviewFile, cropPadding: number, neutrality: number) {
  const img = new Image();
  img.decoding = "async";
  img.src = preview.url;
  await img.decode();

  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 1200;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image cleanup is not supported in this browser.");

  const neutral = Math.round(245 - neutrality * 0.45);
  ctx.fillStyle = `rgb(${neutral}, ${neutral}, ${neutral})`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const inset = Math.round((Math.min(canvas.width, canvas.height) * cropPadding) / 100);
  const drawW = canvas.width - inset * 2;
  const drawH = canvas.height - inset * 2;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, inset, inset, drawW, drawH);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  if (!blob) throw new Error("Could not prepare the cleaned image for upload.");
  return blob;
}

export function RealPhotoUpload({ equipmentId, onUploaded }: Props) {
  const { t } = useI18n();
  const fontClass = useFontClass();
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<PreviewFile | null>(null);
  const [cropPadding, setCropPadding] = useState(4);
  const [neutrality, setNeutrality] = useState(35);
  const [processed, setProcessed] = useState<{ blob: Blob; url: string } | null>(null);
  const [status, setStatus] = useState<Status>({ state: "idle" });

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.url);
    if (processed) URL.revokeObjectURL(processed.url);
  }, [preview, processed]);

  const previewFrameStyle = useMemo(
    () => ({
      padding: `${cropPadding}%`,
      backgroundColor: `rgb(${Math.round(245 - neutrality * 0.45)}, ${Math.round(245 - neutrality * 0.45)}, ${Math.round(245 - neutrality * 0.45)})`,
    }),
    [cropPadding, neutrality],
  );

  const handleFile = async (file: File) => {
    const parsed = fileSchema.safeParse({ size: file.size, type: file.type });
    if (!parsed.success) {
      setStatus({ state: "error", message: parsed.error.issues[0]?.message ?? "Invalid file" });
      return;
    }

    if (file.size > MAX_BYTES) {
      setStatus({ state: "error", message: `Image is ${formatBytes(file.size)}. Maximum allowed size is 8 MB.` });
      return;
    }

    try {
      const nextPreview = await readImage(file);
      const dimensionError = validateDimensions(nextPreview.width, nextPreview.height);
      if (dimensionError) {
        URL.revokeObjectURL(nextPreview.url);
        setStatus({ state: "error", message: dimensionError });
        return;
      }
      if (preview) URL.revokeObjectURL(preview.url);
      if (processed) URL.revokeObjectURL(processed.url);
      setProcessed(null);
      setPreview(nextPreview);
      setStatus({ state: "preview" });
    } catch (err) {
      setStatus({ state: "error", message: err instanceof Error ? err.message : "Could not read image" });
    }
  };

  const applyCleanup = async () => {
    if (!preview) return;
    setStatus({ state: "processing" });

    try {
      const cleaned = await cleanupImage(preview, cropPadding, neutrality);
      if (cleaned.size > MAX_BYTES) {
        setStatus({ state: "error", message: "Cleaned image is larger than 8 MB. Reduce image size and try again." });
        return;
      }
      if (processed) URL.revokeObjectURL(processed.url);
      setProcessed({ blob: cleaned, url: URL.createObjectURL(cleaned) });
      setStatus({ state: "processed" });
    } catch (err) {
      setStatus({ state: "error", message: err instanceof Error ? err.message : "Cleanup failed" });
    }
  };

  const saveProcessedPhoto = async () => {
    if (!processed || !preview) return;

    try {
      setStatus({ state: "uploading" });
      const path = `${equipmentId.toUpperCase()}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.jpg`;

      const { error: uploadErr } = await supabase.storage
        .from("equipment-real-photos")
        .upload(path, processed.blob, { contentType: "image/jpeg", cacheControl: "31536000" });
      if (uploadErr) throw uploadErr;

      const { data: pub } = supabase.storage.from("equipment-real-photos").getPublicUrl(path);
      const publicUrl = pub.publicUrl;

      const { error: insertErr } = await supabase.from("real_photos").insert({
        equipment_id: equipmentId.toUpperCase(),
        storage_path: path,
        public_url: publicUrl,
        sort_index: Date.now(),
      });
      if (insertErr) throw insertErr;

      setStatus({ state: "success", url: publicUrl });
      await onUploaded(publicUrl);
      URL.revokeObjectURL(preview.url);
      URL.revokeObjectURL(processed.url);
      setPreview(null);
      setProcessed(null);
    } catch (err) {
      setStatus({ state: "error", message: err instanceof Error ? err.message : "Upload failed" });
    }
  };

  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) void handleFile(f);
    e.target.value = "";
  };

  const busy = status.state === "processing" || status.state === "uploading";

  return (
    <div className="card-glass mt-4 rounded-md border border-border bg-card/60 p-4">
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-sm bg-gradient-iron text-white">
          <Camera className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className={`font-display text-[11px] font-bold uppercase tracking-[0.16em] text-iron ${fontClass}`}>
            {t("realPhoto.upload.title")}
          </p>
          <p className={`mt-1 text-xs leading-relaxed text-muted-foreground ${fontClass}`}>
            {t("realPhoto.upload.help")}
          </p>

          <input
            ref={inputRef}
            type="file"
            accept={ACCEPTED.join(",")}
            onChange={onChange}
            className="hidden"
            aria-label={t("realPhoto.upload.title")}
          />

          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            className={`mt-3 inline-flex items-center gap-2 rounded-sm border-2 border-safety bg-safety/5 px-4 py-2 text-xs font-semibold uppercase tracking-wider text-safety transition-colors hover:bg-safety hover:text-white disabled:opacity-60 ${fontClass}`}
          >
            <Camera className="h-3.5 w-3.5" />
            {t("realPhoto.upload.cta")}
          </button>

          {preview && (
            <div className="mt-4 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
              <div className="overflow-hidden rounded-sm border border-border bg-muted" style={processed ? undefined : previewFrameStyle}>
                <img src={processed?.url ?? preview.url} alt="" className="aspect-[4/3] h-full w-full rounded-[2px] object-cover" />
              </div>
              <div className="space-y-4 rounded-sm border border-border bg-background/70 p-3">
                <div className="flex items-center gap-2 text-iron">
                  <SlidersHorizontal className="h-4 w-4 text-safety" />
                  <p className={`text-[11px] font-bold uppercase tracking-[0.16em] ${fontClass}`}>{t("realPhoto.cleanup.title")}</p>
                </div>
                <label className={`block text-xs font-semibold text-muted-foreground ${fontClass}`}>
                  <span className="mb-2 flex items-center justify-between gap-2">
                    {t("realPhoto.cleanup.crop")}
                    <span className="text-iron">{cropPadding}%</span>
                  </span>
                  <input type="range" min="0" max="12" value={cropPadding} onChange={(e) => setCropPadding(Number(e.target.value))} className="w-full accent-safety" />
                </label>
                <label className={`block text-xs font-semibold text-muted-foreground ${fontClass}`}>
                  <span className="mb-2 flex items-center justify-between gap-2">
                    {t("realPhoto.cleanup.neutral")}
                    <span className="text-iron">{neutrality}%</span>
                  </span>
                  <input type="range" min="0" max="100" step="5" value={neutrality} onChange={(e) => setNeutrality(Number(e.target.value))} className="w-full accent-safety" />
                </label>
                <button
                  type="button"
                  onClick={applyCleanup}
                  disabled={busy}
                  className={`inline-flex w-full items-center justify-center gap-2 rounded-sm border-2 border-safety bg-safety/5 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-safety transition-colors hover:bg-safety hover:text-white disabled:opacity-60 ${fontClass}`}
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Crop className="h-3.5 w-3.5" />}
                  {status.state === "processing" ? t("realPhoto.cleanup.processing") : t("realPhoto.cleanup.apply")}
                </button>
                <button
                  type="button"
                  onClick={saveProcessedPhoto}
                  disabled={busy || !processed}
                  className={`inline-flex w-full items-center justify-center gap-2 rounded-sm border-2 border-iron bg-iron px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-white transition-colors hover:bg-iron-deep disabled:opacity-40 ${fontClass}`}
                >
                  {status.state === "uploading" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  {status.state === "uploading" ? t("realPhoto.upload.uploading") : t("realPhoto.cleanup.save")}
                </button>
              </div>
            </div>
          )}

          {status.state === "success" && (
            <p className={`mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-success ${fontClass}`}>
              <Check className="h-3.5 w-3.5" />
              {t("realPhoto.upload.success")}
            </p>
          )}
          {status.state === "error" && (
            <p className={`mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-destructive ${fontClass}`}>
              <X className="h-3.5 w-3.5" />
              {status.message}
            </p>
          )}
          {status.state === "preview" && (
            <p className={`mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground ${fontClass}`}>
              <Upload className="h-3.5 w-3.5" />
              {t("realPhoto.cleanup.previewReady")}
            </p>
          )}
          {status.state === "processed" && (
            <p className={`mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-success ${fontClass}`}>
              <Check className="h-3.5 w-3.5" />
              {t("realPhoto.cleanup.processedReady")}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

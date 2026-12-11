import { useEffect, useRef, useState } from "react";
import { FileText, Upload } from "lucide-react";
import { useLanguage } from "../i18n/translations";
import { SparklesIcon } from "./Icons";

interface DocumentIntakeDropzoneProps {
  title?: string;
  accept: string;
  selectedFile: File | null;
  onFileSelected: (file: File) => void;
  pasteText: string;
  onPasteTextChange: (text: string) => void;
  onSubmitPasteText: () => void;
  pastePlaceholder: string;
  submitPasteLabel?: string;
  busy?: boolean;
  busyLabel?: string;
  defaultPasteOpen?: boolean;
  exampleLabel?: string;
  onTryExample?: () => void;
  pasteTextareaId?: string;
}

export function DocumentIntakeDropzone({
  title,
  accept,
  selectedFile,
  onFileSelected,
  pasteText,
  onPasteTextChange,
  onSubmitPasteText,
  pastePlaceholder,
  submitPasteLabel,
  busy = false,
  busyLabel,
  defaultPasteOpen = false,
  exampleLabel,
  onTryExample,
  pasteTextareaId,
}: DocumentIntakeDropzoneProps) {
  const { t } = useLanguage();
  const [pasteOpen, setPasteOpen] = useState(defaultPasteOpen);
  const [dragActive, setDragActive] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (pasteOpen) {
      const id = window.requestAnimationFrame(() => {
        textareaRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(id);
    }
  }, [pasteOpen]);

  function openFilePicker() {
    fileInputRef.current?.click();
  }

  function handleTogglePaste() {
    setPasteOpen((prev) => !prev);
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      onFileSelected(dropped);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border-[1.5px] border-blue-200 bg-blue-50/40 p-4">
      <input
        ref={fileInputRef}
        type="file"
        accept={accept}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(e) => {
          const picked = e.target.files?.[0] ?? null;
          e.target.value = "";
          if (picked) {
            onFileSelected(picked);
          }
        }}
      />

      {title && (
        <div className="flex items-center gap-1.5 text-[15px] font-bold text-[#0F2942]">
          <SparklesIcon className="h-4 w-4 shrink-0 text-blue-600" />
          <span>{title}</span>
        </div>
      )}

      <div
        onClick={() => openFilePicker()}
        onDragEnter={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setDragActive(false);
        }}
        onDrop={handleDrop}
        className={`flex cursor-pointer flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-dashed p-3.5 transition ${
          dragActive
            ? "border-blue-600 bg-blue-100/70"
            : "border-slate-300 bg-white hover:border-blue-400"
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-[#0F2942]">
            {t("intake.dropHint")}
          </div>
          {selectedFile && (
            <div className="mt-1 truncate text-xs font-medium text-blue-700">
              {t("intake.selectedFile")} <span className="font-mono">{selectedFile.name}</span>
            </div>
          )}
        </div>

        <div className="relative z-10 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openFilePicker();
            }}
            className="lg-btn-secondary min-h-[40px] cursor-pointer border-blue-300 px-3.5 py-2 text-sm text-blue-700 hover:bg-blue-50"
          >
            <Upload className="h-4 w-4 shrink-0" />
            <span>{busy ? (busyLabel ?? t("intake.reading")) : t("intake.addFiles")}</span>
          </button>

          <button
            type="button"
            aria-expanded={pasteOpen}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleTogglePaste();
            }}
            className={`min-h-[40px] cursor-pointer inline-flex items-center gap-2 rounded-xl border-[1.5px] px-3.5 py-2 text-sm font-semibold transition ${
              pasteOpen
                ? "border-[#0F2942] bg-[#0F2942] text-white"
                : "border-slate-300 bg-white text-[#0F2942] hover:bg-slate-50"
            }`}
          >
            <FileText className="h-4 w-4 shrink-0" />
            <span>{pasteOpen ? t("intake.hideText") : t("intake.pasteText")}</span>
          </button>
        </div>
      </div>

      {pasteOpen && (
        <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
          <textarea
            id={pasteTextareaId}
            ref={textareaRef}
            rows={3}
            value={pasteText}
            onChange={(e) => onPasteTextChange(e.target.value)}
            placeholder={pastePlaceholder}
            className="lg-input min-h-[84px] text-base"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            {onTryExample && exampleLabel ? (
              <button
                type="button"
                disabled={busy}
                onClick={onTryExample}
                className="cursor-pointer text-xs font-semibold text-blue-700 underline underline-offset-2 hover:text-blue-900"
              >
                {exampleLabel}
              </button>
            ) : (
              <span />
            )}

            <button
              type="button"
              disabled={busy || !pasteText.trim()}
              onClick={onSubmitPasteText}
              className="lg-btn-primary min-h-[40px] cursor-pointer px-4 py-2 text-sm"
            >
              <SparklesIcon className="h-4 w-4 shrink-0" />
              <span>
                {busy
                  ? (busyLabel ?? t("intake.reading"))
                  : (submitPasteLabel ?? t("intake.extractBtn"))}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

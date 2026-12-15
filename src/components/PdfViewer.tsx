import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { RotateCw, ZoomIn, ZoomOut, ChevronLeft, ChevronRight, AlertCircle } from 'lucide-react';
import { fetchAuthorizedBytes } from '../lib/api';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

interface PdfViewerProps {
  invoiceId: string;
  rotation: number;
  onRotationChange: (deg: number) => void;
}

export function PdfViewer({ invoiceId, rotation, onRotationChange }: PdfViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(1);
  const [scale, setScale] = useState(1.1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    setLoading(true);
    setError('');
    setPageNum(1);

    fetchAuthorizedBytes(`/api/invoices/${invoiceId}/pdf`)
      .then((buf) => {
        if (!active) return null;
        loadingTask = pdfjsLib.getDocument({ data: buf });
        return loadingTask.promise;
      })
      .then((doc) => {
        if (!doc) return;
        if (!active) {
          loadingTask?.destroy().catch(() => {});
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'PDFの読み込みに失敗しました');
        setLoading(false);
      });

    return () => {
      active = false;
      if (loadingTask) {
        loadingTask.destroy().catch(() => {});
      }
    };
  }, [invoiceId]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    pdfDoc.getPage(pageNum).then((page) => {
      if (cancelled || !canvasRef.current) return;
      const baseRotation = page.rotate || 0;
      const totalRotation = (baseRotation + rotation) % 360;
      const viewport = page.getViewport({ scale, rotation: totalRotation });
      const canvas = canvasRef.current;
      const context = canvas.getContext('2d');
      if (!context) return;

      canvas.width = viewport.width;
      canvas.height = viewport.height;
      renderTask = page.render({ canvas, canvasContext: context, viewport });
      renderTask.promise.catch(() => {
        // ignore cancellation errors
      });
    });

    return () => {
      cancelled = true;
      if (renderTask) {
        renderTask.cancel();
      }
    };
  }, [pdfDoc, pageNum, scale, rotation]);

  return (
    <div className="flex flex-col h-full border border-slate-200 rounded-lg bg-slate-100 overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white border-b border-slate-200 text-xs">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            disabled={pageNum <= 1}
            className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 disabled:opacity-40"
            title="前のページ"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="font-mono-num px-1.5 text-slate-700 whitespace-nowrap">
            {pageNum} / {numPages}
          </span>
          <button
            type="button"
            onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
            disabled={pageNum >= numPages}
            className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 disabled:opacity-40"
            title="次のページ"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onRotationChange((rotation + 90) % 360)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 whitespace-nowrap shrink-0"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>回転 ({rotation}°)</span>
          </button>
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.6, Number((s - 0.15).toFixed(2))))}
            className="p-1.5 rounded border border-slate-200 hover:bg-slate-50"
            title="縮小"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="font-mono-num text-slate-600 w-11 text-center">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.2, Number((s + 0.15).toFixed(2))))}
            className="p-1.5 rounded border border-slate-200 hover:bg-slate-50"
            title="拡大"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 flex justify-center items-start">
        {loading && (
          <div className="py-12 text-sm text-slate-500">請求書PDFを読み込み中...</div>
        )}
        {error && (
          <div className="flex items-center gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {!loading && !error && (
          <canvas ref={canvasRef} className="shadow-sm bg-white border border-slate-200" />
        )}
      </div>
    </div>
  );
}

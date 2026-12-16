import React, { useEffect, useMemo, useState } from 'react';
import { useData } from '../../context/DataContext';
import { OrderItemRecord } from '../../types';
import { Image as ImageIcon, Loader2, X, ZoomIn } from 'lucide-react';

interface OrderPhotosViewerProps {
  orderId: string;
  items?: OrderItemRecord[];
  localPreviewMap?: Record<string, string>;
  title?: string;
}

export const OrderPhotosViewer: React.FC<OrderPhotosViewerProps> = ({
  orderId,
  items = [],
  localPreviewMap,
  title = 'Photos des articles',
}) => {
  const { getOrderPhotoUrls } = useData();
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<{ url: string; label: string } | null>(null);

  const photoEntries = useMemo(() => {
    const list: Array<{ path: string; itemLabel: string }> = [];
    for (const item of items) {
      const label = item.is_custom_item && item.custom_item_name ? item.custom_item_name : item.item_name;
      for (const p of item.photo_paths || []) {
        if (p && !list.some((x) => x.path === p)) {
          list.push({ path: p, itemLabel: label });
        }
      }
    }
    return list;
  }, [items]);

  useEffect(() => {
    if (!orderId || photoEntries.length === 0) return;
    const missingPaths = photoEntries
      .map((e) => e.path)
      .filter((p) => !localPreviewMap?.[p] && !signedUrls[p]);
    if (missingPaths.length === 0) return;

    let active = true;
    setLoading(true);
    void getOrderPhotoUrls(orderId, missingPaths)
      .then((urls) => {
        if (!active) return;
        setSignedUrls((prev) => ({ ...prev, ...urls }));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [orderId, photoEntries, localPreviewMap, getOrderPhotoUrls]);

  if (photoEntries.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-zinc-500">
        <span className="inline-flex items-center gap-1.5">
          <ImageIcon className="w-3.5 h-3.5 text-[#FF4D00]" />
          {title} ({photoEntries.length})
        </span>
        {loading && (
          <span className="inline-flex items-center gap-1 text-zinc-400 normal-case font-medium">
            <Loader2 className="w-3 h-3 animate-spin" /> Chargement sécurisé...
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {photoEntries.map((entry) => {
          const url = localPreviewMap?.[entry.path] || signedUrls[entry.path];
          return (
            <button
              key={entry.path}
              type="button"
              disabled={!url}
              onClick={() => url && setLightboxUrl({ url, label: entry.itemLabel })}
              className="group relative w-16 h-16 rounded-xl overflow-hidden border border-zinc-200 bg-zinc-100 flex items-center justify-center shrink-0 hover:border-[#FF4D00] transition"
              title={entry.itemLabel}
            >
              {url ? (
                <>
                  <img
                    src={url}
                    alt={entry.itemLabel}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                  <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-white">
                    <ZoomIn className="w-4 h-4" />
                  </span>
                </>
              ) : (
                <ImageIcon className="w-5 h-5 text-zinc-400" />
              )}
            </button>
          );
        })}
      </div>

      {lightboxUrl && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] bg-black/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <div
            className="relative max-w-2xl w-full bg-zinc-950 border border-zinc-800 rounded-3xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800 text-xs text-white">
              <span className="font-bold truncate">{lightboxUrl.label}</span>
              <button
                type="button"
                onClick={() => setLightboxUrl(null)}
                aria-label="Fermer l'aperçu photo"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-black flex items-center justify-center max-h-[75vh]">
              <img
                src={lightboxUrl.url}
                alt={lightboxUrl.label}
                className="max-h-[70vh] w-auto object-contain rounded-xl"
                referrerPolicy="no-referrer"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(() => {
  const rootDir = import.meta.dirname || process.cwd();
  let dotEnv: Record<string, string> = {};
  try {
    const envPath = path.resolve(rootDir, '.env');
    if (fs.existsSync(envPath)) {
      dotEnv = dotenv.parse(fs.readFileSync(envPath, 'utf-8'));
    }
  } catch {
    dotEnv = {};
  }

  const isValidKey = (val?: string) => {
    const t = (val || '').trim();
    if (!t || /\s/.test(t) || t.startsWith('sb_secret_')) return false;
    return t.startsWith('sb_publishable_') || (t.startsWith('eyJ') && t.split('.').length === 3);
  };

  const resolvedUrl =
    process.env.VITE_SUPABASE_URL && process.env.VITE_SUPABASE_URL.startsWith('http')
      ? process.env.VITE_SUPABASE_URL.trim()
      : (dotEnv.VITE_SUPABASE_URL || '').trim();
  const resolvedPubKey = isValidKey(process.env.VITE_SUPABASE_PUBLISHABLE_KEY)
    ? process.env.VITE_SUPABASE_PUBLISHABLE_KEY!.trim()
    : isValidKey(dotEnv.VITE_SUPABASE_PUBLISHABLE_KEY)
    ? dotEnv.VITE_SUPABASE_PUBLISHABLE_KEY.trim()
    : '';
  const resolvedAnonKey = isValidKey(process.env.VITE_SUPABASE_ANON_KEY)
    ? process.env.VITE_SUPABASE_ANON_KEY!.trim()
    : isValidKey(dotEnv.VITE_SUPABASE_ANON_KEY)
    ? dotEnv.VITE_SUPABASE_ANON_KEY.trim()
    : '';

  const isCapacitorBuild = process.env.CAPACITOR_BUILD === 'true';

  return {
    define: {
      ...(resolvedUrl ? { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(resolvedUrl) } : {}),
      ...(resolvedPubKey
        ? { 'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(resolvedPubKey) }
        : {}),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(resolvedAnonKey),
    },
    plugins: [
      react(),
      tailwindcss(),
      ...(!isCapacitorBuild
        ? [
            VitePWA({
              registerType: 'autoUpdate',
              includeAssets: ['icon.svg'],
              manifest: {
                id: '/',
                name: 'BKO-Livraison - Gestion Logistique Bamako',
                short_name: 'BKOLivraison',
                description:
                  'Plateforme professionnelle de gestion de livraison et logistique urbaine à Bamako, Mali.',
                theme_color: '#0B192C',
                background_color: '#0B192C',
                display: 'standalone',
                start_url: '/',
                scope: '/',
                icons: [
                  {
                    src: '/icon.svg',
                    sizes: '512x512',
                    type: 'image/svg+xml',
                    purpose: 'any',
                  },
                ],
              },
              workbox: {
                globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
                maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
              },
              devOptions: {
                enabled: false,
              },
            }),
          ]
        : []),
    ],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.'),
      },
    },
    server: {
      hmr: process.env.ENABLE_HMR === 'true' ? true : false,
      watch: process.env.ENABLE_HMR === 'true' ? {} : null,
    },
  };
});

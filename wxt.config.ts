import { defineConfig } from 'wxt';
import preact from '@preact/preset-vite';

export default defineConfig({
  srcDir: 'src',
  publicDir: '../public',
  zip: {
    excludeSources: ['官网/**', 'docs/**'],
    artifactTemplate: '{{name}}-{{version}}-{{browser}}.zip',
    sourcesTemplate: '{{name}}-{{version}}-sources.zip',
  },
  vite: () => ({
    plugins: [
      preact() as any,
      {
        name: 'escape-extension-noncharacters',
        enforce: 'post',
        generateBundle(_, bundle) {
          // Chromium rejects literal Unicode noncharacters in content scripts.
          // Preserve KaTeX's regex range endpoint as a JS escape after minification.
          for (const chunk of Object.values(bundle)) {
            if (chunk.type === 'chunk') {
              chunk.code = chunk.code.replace(/\uFFFF/g, '\\uFFFF');
            }
          }
        },
      },
    ],
    build: {
      minify: 'esbuild',
      cssMinify: true,
    },
  }),
  manifest: ({ browser }) => {
    const isFirefox = browser === 'firefox';
    return {
      name: 'Sublite',
      short_name: 'Sublite',
      description:
        'Lightweight, fast subtitle, ASR fallback & AI summary extension for Bilibili and YouTube.',
      // Fixed extension ID: Chromium uses public key, Firefox uses gecko.id
      ...(isFirefox
        ? {
            browser_specific_settings: {
              gecko: {
                id: 'sublite@sublite.app',
                strict_min_version: '128.0',
              },
            },
          }
        : {
            key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAzMk76tsl9RjO/LvAdgIO/xGVxsKzVkF1k3DAe6HmNfRNrb0PYu1UClXFUKiv2RYK3UH7ditpg2NhZ7z7sWnBjhqcKyRZQ8FjVDveUkuXvWNOCE7GxFmGJ8j3XoAlPTlOGpWrOwf8NkdMqHHEA2oDSsLW29iWzPirxRzU6BW+D8fswL9o+1nNjMWmwho9YB3DQlZh7dv2iD4o45fa+JcEHRVSylgeT3iBljCJdvguPiCiccHFRcRSKlF038vnUEScPb+o8uEHpyDtyslfhtWtoZNPhQq/esMHr8d9i+jXFu0EZ8GB6UEDAj+wVAfcoNazwpMllfyaeb1K5S/RPLO9hwIDAQAB',
          }),
      icons: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
        128: 'icon/128.png',
      },
      permissions: ['storage', 'declarativeNetRequest'],
      host_permissions: [
        '*://*.bilibili.com/*',
        '*://*.hdslb.com/*',
        '*://*.bilivideo.com/*',
        '*://*.bilivideo.cn/*',
        '*://*.akamaized.net/*',
        '*://*.youtube.com/*',
        '*://*.googlevideo.com/*',
        'https://*/*',
        'http://localhost/*',
        'http://127.0.0.1/*',
      ],
      declarative_net_request: {
        rule_resources: [
          {
            id: 'bilibili_audio_headers',
            enabled: true,
            path: 'rules/bilibili-audio.json',
          },
        ],
      },
    };
  },
});

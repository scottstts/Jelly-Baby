// vite.config.js
import { defineConfig } from 'vite'

const runtimeSourceSuffix='/src/app/runtime.ts'

function runtimeModulePreload() {
  let base='/'

  return {
    name:'jelly-runtime-module-preload',
    configResolved(config) {
      base=config.base
    },
    transformIndexHtml: {
      order:'post',
      handler(_html,context) {
        let href=`${base}src/app/runtime.ts`

        if(context.bundle) {
          const runtimeChunk=Object.values(context.bundle).find(output =>
            output.type==='chunk'&&output.facadeModuleId?.endsWith(runtimeSourceSuffix)
          )

          if(!runtimeChunk)throw new Error('Unable to find the emitted runtime chunk for modulepreload')
          href=`${base}${runtimeChunk.fileName}`
        }

        return [{
          tag:'link',
          attrs:{rel:'modulepreload',href},
          injectTo:'head'
        }]
      }
    }
  }
}

// Deployed builds stream startup assets as byte ranges of the CDN asset pack
// (src/asset-pack/source.ts, started from main.ts). The development preloads of
// repository copies would download every startup asset a second time, so they
// are dropped before Vite resolves them. Their platform-pruning script goes too.
function stripRepositoryAssetPreloads() {
  return {
    name:'jelly-strip-repository-asset-preloads',
    apply:'build',
    transformIndexHtml: {
      order:'pre',
      handler(html) {
        const stripped=html
          .replace(/^[ \t]*<link rel="preload" href="\/src\/assets\/[^>]*>\r?\n/gm,'')
          .replace(/^[ \t]*<script>\s*for\(const link of document\.querySelectorAll\('\[data-jelly-platform\]'\)\)[^<]*<\/script>\r?\n/m,'');
        if(stripped.includes('/src/assets/'))throw new Error('index.html still references a repository asset after preload stripping');
        return stripped;
      }
    }
  }
}

export default defineConfig({
  plugins:[stripRepositoryAssetPreloads(),runtimeModulePreload()],
  server: {
    allowedHosts: true
  }
})

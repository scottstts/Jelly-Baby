import './style.css';
import { flavorPickerMarkup } from './app/flavor-picker.ts';
import { characterSwitchMarkup } from './app/character-switch.ts';
import { LoadingScreen, loadingScreenMarkup } from './app/loading-screen.ts';
import { startupPlatformProfile } from './app/platform-profile.ts';
import { assetProgress, onAssetProgress, prefetchAssets } from './asset-pack/source.ts';
import { startupAssetPaths } from './asset-pack/startup.ts';

// Start the startup asset transfer before the runtime module graph and WebGPU,
// so downloads overlap the rest of boot.
const mobile=startupPlatformProfile().mobile,startupAssets=startupAssetPaths(mobile);
prefetchAssets(startupAssets);

document.querySelector<HTMLDivElement>('#app')!.innerHTML=`
  <main id="viewport" aria-label="Jelly baby playground"></main>
  <header class="masthead"><span class="eyebrow">a small, soft world</span><h1>jelly baby<span>.</span></h1></header>
  <nav class="actions" aria-label="Game controls">
    <button id="sound" class="icon-button" aria-label="Mute sound" aria-pressed="false" title="Sound">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path class="sound-waves" d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/><path class="sound-off" d="m15 9 6 6m0-6-6 6"/></svg>
    </button>
    <button id="reset" class="icon-button" aria-label="Reset jelly baby" title="Reset">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4.5 8a8 8 0 1 1-.1 8M4 3v6h6"/></svg>
    </button>
    ${flavorPickerMarkup()}
    ${characterSwitchMarkup()}
    <button id="lighting-mode" class="icon-button" type="button" aria-label="Switch to night mode" aria-pressed="false" title="Switch to night mode">
      <svg class="day-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg>
      <svg class="night-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M20.5 14A8.5 8.5 0 0 1 10 3.5 8.5 8.5 0 1 0 20.5 14Z"/></svg>
    </button>
  </nav>
  <footer class="desktop-hints" aria-label="Keyboard controls">
    <span><kbd>W</kbd><span class="key-row"><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span></span><span class="hint-label">wander</span>
    <span class="separator"></span><kbd class="space-key">space</kbd><span class="hint-label">hop</span>
    <span class="separator"></span><svg class="mouse" viewBox="0 0 20 25" fill="none" stroke="currentColor"><rect x="3.5" y="1.5" width="13" height="21" rx="6.5"/><path d="M10 5v5"/></svg><span class="hint-label">orbit · grab</span>
  </footer>
  <div class="touch-controls" aria-label="Touch controls">
    <button class="joystick" data-joystick type="button" aria-label="Move">
      <span class="joystick-track" aria-hidden="true"></span>
      <span class="joystick-knob" aria-hidden="true"></span>
    </button>
    <button class="jump" data-control="Space" aria-label="Jump"><svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 21V6m-6 6 6-6 6 6M6 24h16"/></svg><span>hop</span></button>
  </div>
  ${loadingScreenMarkup(mobile)}
`;

let stage='Loading the game',failed=false,game:{start:()=>Promise<void>;stop:()=>void}|undefined;
const loading=new LoadingScreen(stage);
const stopDownloadProgress=onAssetProgress(()=>loading.download(assetProgress(startupAssets)));
function fail(reason:unknown) {
  if(failed)return;failed=true;game?.stop();stopDownloadProgress();
  const error=reason instanceof Error?reason:new Error(String(reason));
  loading.fail(`${stage}\n${error.message}\n\nViewport: ${innerWidth} × ${innerHeight} · DPR ${devicePixelRatio}\n${navigator.userAgent}`);
  console.error(`[Jelly Baby / ${stage}]`,error);
}
window.addEventListener('error',event=>fail(event.error||event.message));
window.addEventListener('unhandledrejection',event=>fail(event.reason));

// One observed chain covers imports, initialization, compilation, warmup,
// first render, the wait for the player to enter, and starting the loop.
void import('./app/runtime.ts').then(({startGame})=>startGame(message=>{
  if(failed)throw new Error('Startup aborted after a GPU failure');
  stage=message;loading.stage(message);
},fail)).then(async started=>{
  game=started;stopDownloadProgress();
  if(failed){game.stop();return;}
  stage='Ready';await loading.ready();
  if(failed)return;
  stage='Starting the loop';await game.start();
  if(failed)return;
  stage='Playing';loading.hide();
}).catch(fail);

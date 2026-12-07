/** How far through startup each boot stage is. Stages outside this list have no known length. */
const BOOT_PROGRESS:Record<string,number>={
  'Loading the game':.04,
  'Starting WebGPU':.1,
  'Loading the little room':.14,
  'Making a little jelly':.6,
  'Settling in':.68,
  'Warming collisions':.74,
  'Compiling the material':.82,
  'Drawing the first frame':.95,
  'Ready':1,
  'Playing':1,
};
/** Startup downloads fill the bar between these two boot fractions. */
const DOWNLOAD_FROM=.04,DOWNLOAD_TO=.56;

export function loadingScreenMarkup(mobile:boolean) {
  return `<section id="loading" role="status" aria-live="polite">
    <div class="loading-card">
      <div class="jelly-mark" aria-hidden="true"></div>
      <p class="loading-eyebrow">a small, soft world</p>
      <h2 class="loading-title">jelly baby<span>.</span></h2>
      <div class="loading-action">
        <div class="loading-progress">
          <div id="load-bar" role="progressbar" aria-label="Loading progress" aria-valuemin="0" aria-valuemax="100"><span></span></div>
          <p class="loading-status"><span id="load-message">Warming up the world</span><span id="load-percent"></span></p>
        </div>
        <button id="enter" type="button" tabindex="-1">${mobile?'tap':'click'} to enter</button>
      </div>
      <pre id="fatal" hidden></pre><button id="retry" type="button" hidden>Try again</button>
    </div>
    <p class="loading-foot">best with sound on</p>
  </section>`;
}

/**
 * The startup and loading card. Boot stages have a known order, so they fill a
 * determinate bar that startup downloads advance between stages; later loads
 * (world travel, the second character) report stages of unknown length and
 * sweep instead. A finished boot waits for the player to enter.
 */
export class LoadingScreen {
  private readonly root=document.querySelector<HTMLElement>('#loading')!;
  private readonly bar=this.root.querySelector<HTMLDivElement>('#load-bar')!;
  private readonly fill=this.bar.querySelector<HTMLSpanElement>('span')!;
  private readonly message=this.root.querySelector<HTMLElement>('#load-message')!;
  private readonly percent=this.root.querySelector<HTMLElement>('#load-percent')!;
  private readonly enterButton=this.root.querySelector<HTMLButtonElement>('#enter')!;
  private booting=true;
  private bootProgress=0;
  private gate:AbortController|undefined;

  constructor(stage:string) {this.stage(stage);}

  stage(stage:string) {
    this.message.textContent=stage;
    const progress=BOOT_PROGRESS[stage];
    if(this.booting&&progress!==undefined){this.setBoot(progress);return;}
    this.root.classList.remove('ready');
    this.bar.classList.toggle('indeterminate',progress===undefined);
    this.percent.textContent='';
    if(progress===undefined){this.bar.removeAttribute('aria-valuenow');this.fill.style.width='';return;}
    this.bar.setAttribute('aria-valuenow',String(Math.round(progress*100)));
    this.fill.style.width=`${progress*100}%`;
  }

  /** Startup download fraction (0–1) across every startup asset. */
  download(fraction:number) {
    if(this.booting)this.setBoot(DOWNLOAD_FROM+(DOWNLOAD_TO-DOWNLOAD_FROM)*fraction);
  }

  /** The boot bar only moves forward, whichever of stages or bytes is ahead. */
  private setBoot(progress:number) {
    this.bootProgress=Math.max(this.bootProgress,Math.min(1,progress));
    const percent=Math.round(this.bootProgress*100);
    this.bar.classList.remove('indeterminate');
    this.bar.setAttribute('aria-valuenow',String(percent));
    this.fill.style.width=`${this.bootProgress*100}%`;
    this.percent.textContent=`${percent}%`;
  }

  /** Shows the enter button and resolves when the player clicks, taps, or presses Enter/Space. */
  ready() {
    this.stage('Ready');this.booting=false;
    this.root.classList.add('ready');
    this.enterButton.tabIndex=0;
    this.enterButton.focus({preventScroll:true});
    this.gate=new AbortController();
    const signal=this.gate.signal;
    return new Promise<void>(resolve=>{
      const enter=()=>{this.gate?.abort();this.gate=undefined;this.enterButton.tabIndex=-1;this.enterButton.blur();resolve();};
      this.root.addEventListener('click',enter,{signal});
      // Capture keys before the game's window listeners: nothing but entering
      // happens while the card is up.
      window.addEventListener('keydown',event=>{
        event.stopPropagation();
        if(event.repeat||(event.code!=='Enter'&&event.code!=='NumpadEnter'&&event.code!=='Space'))return;
        event.preventDefault();enter();
      },{capture:true,signal});
    });
  }

  hide() {
    this.root.classList.add('hidden');
    if(document.activeElement instanceof HTMLElement&&this.root.contains(document.activeElement))document.activeElement.blur();
  }

  fail(diagnostics:string) {
    this.gate?.abort();this.gate=undefined;this.booting=false;
    this.root.classList.remove('hidden','ready');this.root.classList.add('failed');
    this.bar.hidden=true;this.percent.textContent='';
    this.root.querySelector('.loading-title')!.textContent='a little hiccup.';
    this.message.textContent='The game couldn’t start. Details below.';
    const fatal=this.root.querySelector<HTMLPreElement>('#fatal')!;fatal.hidden=false;fatal.textContent=diagnostics;
    const retry=this.root.querySelector<HTMLButtonElement>('#retry')!;retry.hidden=false;
    retry.addEventListener('click',()=>location.reload(),{once:true});
  }
}

/** How far through startup each boot stage is. Stages outside this list have no known length. */
const BOOT_PROGRESS:Record<string,number>={
  'Loading the game':.06,
  'Starting WebGPU':.14,
  'Loading the little room':.3,
  'Making a little jelly':.5,
  'Settling in':.62,
  'Warming collisions':.7,
  'Compiling the material':.8,
  'Drawing the first frame':.95,
  'Playing':1,
};

export function loadingBarMarkup() {
  return '<div id="load-bar" role="progressbar" aria-label="Loading progress" aria-valuemin="0" aria-valuemax="100"><span></span></div>';
}

/**
 * Follows the stage messages the loading card already shows. Boot stages have a
 * known order, so they fill a determinate bar; later loads (world travel, the
 * second character) report a single stage of unknown length and sweep instead.
 */
export class LoadingBar {
  private readonly bar=document.querySelector<HTMLDivElement>('#load-bar')!;
  private readonly fill=this.bar.querySelector<HTMLSpanElement>('span')!;
  constructor(stage:string) {this.show(stage);}
  show(stage:string) {
    const progress=BOOT_PROGRESS[stage];
    this.bar.classList.toggle('indeterminate',progress===undefined);
    if(progress===undefined){this.bar.removeAttribute('aria-valuenow');this.fill.style.width='';return;}
    this.bar.setAttribute('aria-valuenow',String(Math.round(progress*100)));
    this.fill.style.width=`${progress*100}%`;
  }
  /** A failed start has no progress to report. */
  hide() {this.bar.hidden=true;}
}

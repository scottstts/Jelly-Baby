import type { FishHost, FishSession } from './fish-session.ts';

export function characterSwitchMarkup() {
  return `<button id="character" class="icon-button" type="button" aria-label="Switch to the big fat fish" aria-pressed="false" title="Switch to the big fat fish">
      <svg class="fish-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><path d="M3 12c2.6-4 6-6 9.5-6 2.6 0 4.8 1.200 6.500 3.200L22 7.500v9l-3-1.700C17.300 16.800 15.100 18 12.500 18 9 18 5.600 16 3 12Z"/><circle cx="8" cy="11" r=".9" fill="currentColor" stroke="none"/><path d="M12.500 9.500c1 1.600 1 3.400 0 5"/></svg>
      <svg class="jelly-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><path d="M12 3.500c2.300 0 3.800 1.600 3.800 3.600 0 .8-.2 1.500-.6 2.100 1.900.5 3.800 1.500 3.800 3.100 0 1.100-1 1.700-2.200 1.600.5 2.200.7 4.400-.4 5.600-.9 1-2.300.9-2.900-.3-.4-.8-.6-1.700-1.500-1.700s-1.100.9-1.500 1.700c-.6 1.200-2 1.300-2.900.3-1.100-1.200-.9-3.400-.4-5.600C6 14 5 13.400 5 12.300c0-1.600 1.900-2.600 3.800-3.100-.4-.6-.6-1.300-.6-2.100 0-2 1.500-3.600 3.800-3.600Z"/></svg>
    </button>`;
}

export type CharacterHost={
  fish:FishHost;
  stage:(message:string)=>void;
  /** True while travel, a menu or a lighting change owns the frame. */
  busy:()=>boolean;
  /** Freeze and hide the jelly baby with every world and facility. */
  pauseJelly:()=>void;
  /** Restore exactly what pauseJelly hid, with jelly lighting brought up to date. */
  resumeJelly:()=>Promise<void>;
  /** Present one finished frame, first compiling newly visible materials when `warm`. */
  commit:(warm:boolean)=>Promise<void>;
};

/**
 * The character button. The jelly baby and its worlds are paused in place, not
 * torn down, so switching back resumes the exact moment the player left.
 */
export class CharacterSwitch {
  /** The active alternate character, or undefined while the jelly baby plays. */
  fish:FishSession|undefined;
  switching=false;
  private loaded:FishSession|undefined;
  private disposed=false;
  private readonly button=document.querySelector<HTMLButtonElement>('#character')!;
  private readonly abort=new AbortController();
  private readonly host:CharacterHost;
  constructor(host:CharacterHost) {
    this.host=host;
    this.button.addEventListener('click',event=>{
      if(event.detail>0)this.button.blur();
      void this.toggle().catch(host.fish.fail);
    },{signal:this.abort.signal});
  }
  private async toggle() {
    if(this.switching||this.disposed||this.host.busy())return;
    this.switching=true;this.button.disabled=true;this.button.setAttribute('aria-busy','true');
    const loading=document.querySelector('#loading')!,toFish=!this.fish,firstVisit=toFish&&!this.loaded;
    try {
      if(firstVisit) {
        // Only the first visit downloads, builds and compiles; afterwards the switch is immediate.
        loading.classList.remove('hidden');this.host.stage('Waking the big fat fish');
        await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
        const {FishSession}=await import('./fish-session.ts');
        if(this.disposed)return;
        this.loaded=await FishSession.load(this.host.fish);
        if(this.disposed){this.loaded.dispose();return;}
      }
      if(toFish) {
        this.host.pauseJelly();await this.loaded!.enter();this.fish=this.loaded;
      } else {
        this.fish!.exit();this.fish=undefined;await this.host.resumeJelly();
      }
      if(this.disposed)return;
      await this.host.commit(firstVisit);
      document.documentElement.classList.toggle('fish-character',toFish);
      const label=toFish?'Switch to the jelly baby':'Switch to the big fat fish';
      this.button.setAttribute('aria-pressed',String(toFish));this.button.setAttribute('aria-label',label);this.button.title=label;
    } finally {
      this.switching=false;
      if(!this.disposed){this.button.disabled=false;this.button.removeAttribute('aria-busy');}
      if(firstVisit){loading.classList.add('hidden');this.host.stage('Playing');}
    }
  }
  dispose() {
    this.disposed=true;this.abort.abort();this.loaded?.dispose();this.fish=undefined;
    document.documentElement.classList.remove('fish-character');
  }
}

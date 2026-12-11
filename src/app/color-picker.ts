import { DEFAULT_JELLY_COLOR, JELLY_COLORS, type JellyColorName } from '../graphics/character/jelly-colors.ts';

export function colorPickerMarkup() {
  const options=Object.entries(JELLY_COLORS).map(([name,color])=>`
    <button class="color-option" type="button" data-color="${name}" aria-pressed="${name===DEFAULT_JELLY_COLOR}" style="--color-color:${color.surface}">
      <span class="color-option-swatch" aria-hidden="true"></span><span>${name}</span>
    </button>`).join('');
  return `<div id="color-picker" class="color-picker">
    <button id="color" class="icon-button color-picker-button" type="button" aria-label="Choose jelly color (currently ${DEFAULT_JELLY_COLOR})" aria-haspopup="true" aria-expanded="false" aria-controls="flavor-menu" title="Jelly flavor: ${DEFAULT_JELLY_FLAVOR}">
      <svg class="palette-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="M12 3C6.48 3 2 6.92 2 11.75C2 16.58 6.48 20.5 12 20.5H13.4C14.6 20.5 15.35 19.2 14.75 18.16C14.24 17.28 14.88 16.18 15.9 16.18H17.2C19.85 16.18 22 14.03 22 11.38C22 6.75 17.52 3 12 3Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
        <circle cx="7.2" cy="10.2" r="1.25" fill="#FFFFFF"/>
        <circle cx="9.8" cy="6.8" r="1.25" fill="#FF0000"/>
        <circle cx="14.2" cy="6.7" r="1.25" fill="#FFFF00"/>
        <circle cx="17.2" cy="9.8" r="1.25" fill="#00FF00"/>
        <circle cx="9.8" cy="6.8" r="1.25" fill="#00FFFF"/>
        <circle cx="14.2" cy="6.7" r="1.25" fill="#0000FF"/>
        <circle cx="17.2" cy="9.8" r="1.25" fill="#FF00FF"/>
      </svg>
    </button>
    <div id="color-menu" class="color-menu" role="group" aria-label="Jelly color choices" hidden>${options}
    </div>
  </div>`;
}

type ColorSelectionHandler=(color:JellyColorName)=>void;

function isJellyColorName(value:string|undefined):value is JellyColorName {
  return value!==undefined&&Object.prototype.hasOwnProperty.call(JELLY_COLORS,value);
}

export class ColorPicker {
  private readonly root:HTMLDivElement;
  private readonly button:HTMLButtonElement;
  private readonly menu:HTMLDivElement;
  private readonly options:NodeListOf<HTMLButtonElement>;
  private readonly onSelect:ColorSelectionHandler;
  private readonly abort=new AbortController();

  constructor(onSelect:ColorSelectionHandler) {
    this.root=document.querySelector<HTMLDivElement>('#color-picker')!;
    this.button=this.root.querySelector<HTMLButtonElement>('#color')!;
    this.menu=this.root.querySelector<HTMLDivElement>('#color-menu')!;
    this.options=this.root.querySelectorAll<HTMLButtonElement>('[data-color]');
    this.onSelect=onSelect;
    const {signal}=this.abort;
    this.button.addEventListener('click',this.toggle,{signal});
    this.options.forEach(option=>option.addEventListener('click',this.choose,{signal}));
    document.addEventListener('pointerdown',this.closeWhenOutside,{signal});
    document.addEventListener('keydown',this.handleKeyDown,{signal});
    this.setSelected(DEFAULT_JELLY_COLOR);
  }

  private toggle=(event:MouseEvent)=>{
    if(this.menu.hidden)this.open(event.detail===0);
    else this.close();
  };

  private open(focusOption:boolean) {
    this.menu.hidden=false;this.button.setAttribute('aria-expanded','true');
    if(focusOption)this.options[this.selectedIndex()]?.focus({preventScroll:true});
  }

  private close=()=>{
    this.menu.hidden=true;this.button.setAttribute('aria-expanded','false');
  };

  private closeWhenOutside=(event:PointerEvent)=>{
    const target=event.target;
    if(!(target instanceof Node)||!this.root.contains(target))this.close();
  };

  private handleKeyDown=(event:KeyboardEvent)=>{
    if(event.key==='Escape'&&!this.menu.hidden) {
      event.preventDefault();this.close();this.button.focus({preventScroll:true});
    }
  };

  private selectedIndex() {
    return [...this.options].findIndex(option=>option.getAttribute('aria-pressed')==='true');
  }

  private choose=(event:MouseEvent)=>{
    const name=(event.currentTarget as HTMLButtonElement).dataset.color;
    if(!isJellyColorName(name))return;
    this.setSelected(name);this.close();
    (event.currentTarget as HTMLButtonElement).blur();
    this.onSelect(name);
  };

  private setSelected(name:JellyColorName) {
    this.button.title=`Jelly color: ${name}`;
    this.button.setAttribute('aria-label',`Choose jelly color (currently ${name})`);
    this.options.forEach(option=>option.setAttribute('aria-pressed',String(option.dataset.color===name)));
  }

  dispose() {this.abort.abort();this.close();}
}

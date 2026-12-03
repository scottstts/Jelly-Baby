import { Vector3 } from 'three/webgpu';

type Grab={readonly target:Vector3;readonly point:Vector3};

/**
 * How far the grip's target may lead the grabbed point (the pull the body resists) and how
 * far the grabbed point may travel from where it was taken before handling counts as rough.
 * Either alone can reach the limit; together they add up (an elliptical boundary).
 */
export const ROUGH_STRETCH=.012,ROUGH_TRAVEL=.075;

/** Classifies the grab in progress as gentle or rough from its peak pull and travel. */
export class GrabRoughness {
  private readonly starts=new WeakMap<Grab,Vector3>();
  private holding=false;
  private peakStretch=0;
  private peakTravel=0;
  /** Whether the current (or most recently released) grab was rough. */
  rough=false;
  /** Sample once per physics step, after the solver has updated each grabbed point. */
  sample(grabs:readonly Grab[]) {
    if(grabs.length===0){this.holding=false;return;}
    if(!this.holding){this.holding=true;this.peakStretch=0;this.peakTravel=0;this.rough=false;}
    for(const grab of grabs) {
      let start=this.starts.get(grab);
      if(!start){start=grab.point.clone();this.starts.set(grab,start);}
      this.peakStretch=Math.max(this.peakStretch,grab.target.distanceTo(grab.point));
      this.peakTravel=Math.max(this.peakTravel,grab.point.distanceTo(start));
    }
    this.rough=(this.peakStretch/ROUGH_STRETCH)**2+(this.peakTravel/ROUGH_TRAVEL)**2>=1;
  }
  reset() {this.holding=false;this.rough=false;}
}

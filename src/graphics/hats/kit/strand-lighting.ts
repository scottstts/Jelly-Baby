import { Color, Vector3, type Camera } from 'three/webgpu';
import { uniform } from 'three/tsl';

/**
 * The game has no analytic lights: its HDR environment carries the light, and its
 * window is measured once per environment (direction, colour, irradiance, and the
 * window's share of the room's light). The fur's strand model shapes its diffuse, its
 * two specular lobes and its back-light against a light direction, so it takes that
 * window as its key light and only the rest of the room's irradiance from the
 * environment; the window is not counted twice.
 */
export const strandLight={
  /** World direction toward the window. */
  direction:uniform(new Vector3(0,1,0)),
  /** View-space direction toward the window, refreshed per camera before fur draws. */
  viewDirection:uniform(new Vector3(0,1,0)),
  /** Window irradiance as a colour (linear). */
  color:uniform(new Color(0,0,0)),
  /** The environment irradiance's share that is not the window. */
  ambient:uniform(1),
};

export type StrandLightSource={incoming:Vector3;color:Color;irradiance:number;windowFraction:number};

export function setStrandLighting(light:StrandLightSource) {
  strandLight.direction.value.copy(light.incoming).negate().normalize();
  strandLight.viewDirection.value.copy(strandLight.direction.value);
  strandLight.color.value.copy(light.color).multiplyScalar(light.irradiance);
  strandLight.ambient.value=1-light.windowFraction;
}

/** Transform the window key-light direction into the active camera's view space once per render. */
export function syncStrandLightView(camera:Camera) {
  strandLight.viewDirection.value.copy(strandLight.direction.value).transformDirection(camera.matrixWorldInverse);
}

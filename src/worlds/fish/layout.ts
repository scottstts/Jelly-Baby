/**
 * The big fat fish's play area: the bare table around her spawn point (the origin).
 * World metres; she stands 8 cm tall.
 */

/**
 * A low rice table at her right (screen-left in the default view, the side turned away
 * from the camera so it stays in frame), half her height, with its four bowls in a row
 * along its length, broadside to the default camera.
 */
export const RICE_TABLE={
  x:-.108,z:-.02,yaw:0,
  /** Along the row of bowls. */
  length:.104,
  depth:.054,
  height:.04,
  topThickness:.0065,
  legWidth:.0085,
  bowlSpacing:.0235,
  /**
   * The prompt appears once her centre is this close to the tabletop's footprint, generously
   * (about a body width short of the table, so her spawn point already qualifies), and stays
   * until she is `leave` away, so the sway of her walk cannot flicker it.
   */
  reach:.09,leave:.11,
};

export const RICE_BOWLS=4;

/**
 * Three free-standing hat stands on the floor at her left (screen-right), mirroring the
 * rice table across her spawn point, left to right as seen from the default camera. They
 * stand along X; the gaps keep the lion's ears, the whale's flippers and the bowl apart.
 */
export const HAT_STANDS={
  z:-.02,
  x:[.115,.22,.312],
  /** The turned stand: dome radii (a hat block), slim post and moulded foot. */
  dome:[.015,.014,.011],post:.003,foot:.013,footHeight:.0035,
  /**
   * Prompt hysteresis, from the nearest stand's axis: her body radius plus the hat's
   * reach (the lion's ears and the whale's flippers stop her about 9 cm from their axes), so the hats are offered
   * once she walks up to them but not from her spawn point.
   */
  reach:.11,leave:.125,
} as const;

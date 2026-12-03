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

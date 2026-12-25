export type LinkState = 'offline'|'connecting'|'online'|'disconnecting';
export interface Drive {
  /** How far the mechanism is engaged, 0 to 1. */
  position:number;
  /** Normalized speed. Momentum carries the motor past disengagement. */
  speed:number;
  /** Integrated speed in seconds, never reconstructed from wall time. */
  travel:number;
}

export function smooth(value:number, from=0, to=1) {
  const t=Math.max(0,Math.min(1,(value-from)/(to-from)));
  return t*t*(3-2*t);
}

function approach(value:number,target:number,step:number) {
  return value<target ? Math.min(target,value+step) : Math.max(target,value-step);
}

/** One clock per visible scene. Rapid reversals continue from the current
 * pose; no timers ever drive the network state or outlive the component. */
export function createDrive(){
  const drive:Drive={position:0,speed:0,travel:0};
  let last:number|undefined;
  return (time:number,state:LinkState='online',moving=true):Drive=>{
    const on=state==='online',pending=state==='connecting';
    const target=on ? 1 : pending ? .46 : 0;
    if(last===undefined || !moving) {
      drive.position=target;
      drive.speed=on ? 1 : pending ? .74 : 0;
    } else {
      const dt=Math.min(.2,Math.max(0,time-last));
      drive.position=approach(drive.position,target,dt/(target>drive.position?1.48:1.22));
      const desired=on ? 1 : pending ? .74 : Math.min(drive.speed,smooth(drive.position,.38,.83));
      const speed=approach(drive.speed,desired,dt*(desired>drive.speed?1.5:.62));
      drive.travel+=dt*(drive.speed+speed)/2;
      drive.speed=speed;
    }
    last=time;
    return drive;
  };
}

/** Blend two *integrated* clocks. Scenery continues at 40% speed at rest,
 * while the actual motor and traffic use travel alone and stop completely. */
export const ambientTime=(seconds:number,drive:Drive)=>seconds*.4+drive.travel*.6;

/** A 33⅓ rpm LP makes a full turn every 1.8 seconds at normal speed. */
export const platterAngle=(travel:number)=>travel*(2*Math.PI/1.8);

// Geometry in the same local units as the deck. The spindle is at (0,0).
export const tonearm={pivot:174,park:.51,arc:.70,tipX:-13,tipY:108} as const;

export function tonearmPose(position:number) {
  // Lift off the rest, swing across the lead-in groove, then lower. On
  // disengagement the same path plays in reverse before the platter stops.
  const reach=smooth(position,.13,.855);
  const lift=smooth(position,0,.15)*(1-smooth(position,.84,1));
  return {angle:tonearm.park+tonearm.arc*reach,lift};
}

type State = 'switching' | 'applied' | 'failed';

/** Fold the wide title-bar route into the space of the dashboard chevron.
 * Keep the outlet label and the connection target in place while it runs. */
export function CompactExitTrack() {
  const bend='M4 12H6C10 12 7 5 11 5H13';
  return <svg className="bw-exit-track" data-state="switching" aria-hidden="true" width="17" height="17"
    viewBox="0 0 17 17" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
    <circle cx="2.75" cy="12" r="1.75"/>
    <path opacity=".38" d={bend}/>
    <path className="bw-route-hop" pathLength="20" d={bend}/>
    <circle cx="14.25" cy="5" r="1.75"/>
  </svg>;
}
const route = 'M6 11h5c6 0 6-6 12-6h2';

/** A short route between two endpoints. Only an acknowledged change gets a tick. */
export function ExitTrack({ state }: { state: State }) {
  return <svg className="bw-exit-track" data-state={state} aria-hidden="true" width="34" height="16"
    viewBox="0 0 34 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="3.5" cy="11" r="2.5"/>
    <path opacity=".38" d={route}/>
    <path key={state} className={state === 'switching' ? 'bw-route-hop' : 'bw-route-result'} pathLength="20" d={route}/>
    {state === 'switching' ? <>
      <circle cx="29" cy="5" r="3"/>
    </> : state === 'applied' ?
      <path className="bw-route-tick" pathLength="12" d="m25 5 2.8 2.9L33 2"/> :
      <path d="m26 2 6 6m0-6-6 6"/>}
  </svg>;
}

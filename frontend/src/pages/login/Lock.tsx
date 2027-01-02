import { useEffect, useRef } from 'react'

const angles = [35, -135, 103, -56, 158, -94]

function Ring({ index, progress, open }: { index: number; progress: number; open: boolean }) {
  const ref = useRef<SVGGElement>(null)
  const spring = useRef({ angle: angles[index], velocity: 0 })
  const target = open ? 0 : angles[index] + progress * (index % 2 ? -1 : 1) * (12 + index * 2)
  useEffect(() => {
    const state = spring.current
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    let last = performance.now()
    function tick(now: number) {
      const dt = Math.min(.032, (now - last) / 1000)
      last = now
      state.velocity += ((target - state.angle) * 310 - state.velocity * 24) * dt
      state.angle += state.velocity * dt
      if (reduced || Math.abs(state.angle - target) + Math.abs(state.velocity) < .05) {
        state.angle = target
        state.velocity = 0
      } else frame = requestAnimationFrame(tick)
      ref.current?.setAttribute('transform', 'rotate(' + (state.angle - 85) + ')')
    }
    tick(last)
    return () => cancelAnimationFrame(frame)
  }, [target])
  return <g ref={ref} transform={'rotate(' + (angles[index] - 85) + ')'}>
    <circle r={84-index*10.8} pathLength="360" strokeDasharray="350 10" strokeWidth="7.8" fill="none" stroke="url(#dial)" />
  </g>
}

export default function Lock({ progress, open, error }: { progress: number; open: boolean; error: boolean }) {
  return <svg className="vault" viewBox="0 0 360 366" aria-hidden="true"
    data-state={open ? 'unlocked' : error ? 'error' : progress ? 'aligning' : 'locked'}>
    <defs>
      <linearGradient id="steel">
        {['#898986','#fdfdfc','#c9c9c6','#92928f','#f3f3f1','#fff','#b8b8b5','#fafaf9','#82827f'].map((color,i)=>
          <stop key={i} offset={i/8} stopColor={color}/>)}
      </linearGradient>
      <linearGradient id="case" x2=".76" y2="1">
        <stop stopColor="#fff"/><stop offset=".6" stopColor="#f5f5f3"/><stop offset="1" stopColor="#cfcfcb"/>
      </linearGradient>
      <linearGradient id="dial" x2=".45" y2="1">
        <stop stopColor="#fff"/><stop offset="1" stopColor="#cdcdc9"/>
      </linearGradient>
      <radialGradient id="lamp" cx=".34" cy=".22" r=".78">
        <stop stopColor="#ff9987"/><stop offset=".62" stopColor="#f45245"/><stop offset="1" stopColor="#c42e26"/>
      </radialGradient>
    </defs>
    <g className="vault-hook" fill="none" strokeLinecap="round">
      <path d="M116 119V99a64 64 0 0 1 128 0v53" stroke="#969693" strokeWidth="34"/>
      <path d="M116 118V98a64 64 0 0 1 128 0v53" stroke="url(#steel)" strokeWidth="32"/>
      <path d="M104 110V98a76 76 0 0 1 145-32" stroke="white" opacity=".6" strokeWidth="3"/>
    </g>
    <rect x="48" y="117" width="264" height="228" rx="56" fill="#b7b7b4"/>
    <rect x="48" y="111" width="264" height="228" rx="56" fill="url(#case)" stroke="#fff"/>
    <g transform="translate(180 225)">
      <circle r="99" fill="url(#case)" stroke="white" strokeWidth="2"/>
      <circle r="92" fill="#939390" stroke="#757572" strokeWidth="2"/>
      {angles.map((_,i)=><Ring key={i} index={i} progress={progress} open={open}/>)}
      <circle r="23" fill="url(#case)"/>
      <g className="vault-core">
        <circle r="19" fill={open ? '#008952' : 'url(#lamp)'}/>
        {open ? <path d="M-9 0l6 6L9-7" stroke="white" strokeWidth="4" strokeLinecap="round" fill="none"/> :
          <path fill="white" d="M-2 1a5 5 0 1 1 4 0l2 8h-8z"/>}
      </g>
    </g>
  </svg>
}

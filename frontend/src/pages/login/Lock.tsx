import { useLayoutEffect, useRef } from 'react'

const angles = [-130, 72, 140, -56, 106, -91]
const radii = angles.map((_, i) => 85 - 10.6 * i)
const alignMs = 235
const flipMs = 210
const liftMs = 285
const endMs = alignMs + flipMs + liftMs + 100
const clamp = (value: number) => Math.max(0, Math.min(1, value))

// Project the arch around the right post. The tube retains its diameter even edge-on.
function arch(t: number) {
  const lift = 38 * Math.sin(clamp(t * 2.4) * Math.PI / 2)
  const turn = clamp((t - .23) / .77)
  const angle = 2.35 * (1 - Math.exp(-5 * turn) * Math.cos(6 * turn)) / (1 - Math.exp(-5) * Math.cos(6))
  const width = 124 * Math.cos(angle)
  return `M${242-width} ${151-lift} V${108-lift} a${Math.max(.01,Math.abs(width/2))} 64 0 0 ${width>0?1:0} ${width} 0 V194`
}

type Props = { progress: number; open: boolean; error: boolean; onOpened: () => void; onFinish: () => void }

export default function Lock({ progress, open, error, onOpened, onFinish }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const springs = useRef(angles.map(angle => ({ angle, velocity: 0 })))
  const finish = useRef(onFinish)
  useLayoutEffect(() => { finish.current = onFinish })

  useLayoutEffect(() => {
    const el = root.current!
    const slots = el.querySelectorAll('mask g')
    const hook = el.querySelector('#vault-arch')!
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const start = performance.now()
    let opened = false
    let last = start
    let frame = 0
    function tick() {
      const now = performance.now()
      const elapsed = reduced?.matches ? endMs : now - start
      const delta = Math.min(.064, (now - last) / 1000)
      last = now
      let moving = false
      // Small substeps keep the damped springs stable on slower displays.
      const stiffness = open ? 1100 : 320
      const damping = open ? 46 : 23
      springs.current.forEach((s, i) => {
        const target = open ? 0 : angles[i] * (1 - .8 * clamp(progress / 6))
        for (let dt = delta; dt > 0; dt -= .004) {
          const h = Math.min(dt, .004)
          s.velocity += ((target - s.angle) * stiffness - s.velocity * damping) * h
          s.angle += s.velocity * h
        }
        if (reduced?.matches || (open && elapsed >= alignMs) ||
            Math.abs(s.angle - target) + Math.abs(s.velocity) < .04) {
          s.angle = target
          s.velocity = 0
        } else moving = true
        slots[i].setAttribute('transform', 'rotate(' + s.angle + ')')
      })
      if (open) {
        const flip = clamp((elapsed - alignMs) / flipMs)
        const lift = clamp((elapsed - alignMs - flipMs) / liftMs)
        el.style.setProperty('--flip', 90 * (1 - Math.cos(Math.PI * flip)) + 'deg')
        hook.setAttribute('d', arch(lift))
        el.style.setProperty('--contact', String(.42 - .36 * clamp(lift * 2.4)))
        if (lift === 1 && !opened) {
          opened = true
          onOpened()
        }
        if (elapsed >= endMs) return finish.current()
      }
      if (moving || open) frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [progress, open, onOpened])

  return <div ref={root} className="vault" aria-hidden="true"
    data-state={open ? 'unlocked' : error ? 'error' : progress ? 'aligning' : 'locked'}>
    <svg viewBox="0 0 360 390">
      <defs>
        {Object.entries({
          shell: ['#fff','#fbfaf8','#eeede9','#d4d3cf'],
          bevel: ['#fff','#e6e5e0','#bcbab5','#aaa9a4'],
          well: ['#66655f','#a6a59f','#e0dfdb','#fff'],
          rim: ['#fff','#f4f3ef','#cecdc8','#9c9b97'],
        }).map(([id, colors])=><linearGradient key={id} id={'vault-'+id} x2=".52" y2=".86">
          {colors.map((color,i)=><stop key={i} offset={i/3} stopColor={color}/>)}
        </linearGradient>)}
        <filter id="vault-blur" x="-50%" width="200%" y="-150%" height="400%">
          <feGaussianBlur stdDeviation="5"/>
        </filter>
        <path id="vault-arch" d={arch(0)}/>
        <clipPath id="vault-socket"><path d="M0 -32H360V143H265Q242 153 219 143H141Q118 153 95 143H0Z"/></clipPath>
      </defs>
      <ellipse cx="191" cy="367" rx="115" ry="10" fill="#514d45" opacity=".22" filter="url(#vault-blur)"/>
      <rect x="44" y="136" width="272" height="235" rx="53" fill="url(#vault-bevel)"/>
      <rect x="44" y="123" width="272" height="239" rx="53" fill="url(#vault-shell)" stroke="white"/>
      <rect x="49" y="147" width="262" height="213" rx="49" fill="url(#vault-shell)"/>
      {[118,242].map(x=><g key={x}>
        <ellipse cx={x} cy="143" rx="26" ry="9" fill="url(#vault-well)"/>
        <ellipse cx={x} cy="142" rx="23" ry="6.8" fill="#34332f"/>
        <ellipse cx={x+6} cy="150" rx="24" ry="7" style={{opacity:'var(--contact,.42)'}} filter="url(#vault-blur)"/>
      </g>)}
      <g clipPath="url(#vault-socket)" fill="none">
        {Array.from({length: 28}, (_,i) => {
          const tone = 119 + Math.round(128 * Math.sin(i / 27 * Math.PI / 2))
          return <use key={i} href="#vault-arch" stroke={`rgb(${tone} ${tone-1} ${tone-5})`}
            strokeWidth={40-i*1.25} transform={`translate(${-i*.32},${-i*.36})`}/>
        })}
      </g>
      <g transform="translate(180 253)">
        <circle r="102" fill="url(#vault-well)" stroke="#fff" strokeWidth="2"/>
        <circle r="94" fill="#45443f" stroke="#888781" strokeWidth="2"/>
        {radii.map((r,i)=><g key={r}>
          <mask id={'slot'+i} maskUnits="userSpaceOnUse" x="-100" y="-100" width="200" height="200">
            <g>
              <circle r={r} transform="rotate(-90)" fill="none" stroke="white" strokeWidth="10.5"
                strokeDasharray={2*Math.PI*r-8+' 8'} strokeDashoffset="-4"/>
            </g>
          </mask>
          <g mask={'url(#slot'+i+')'} fill="none">
            <circle r={r} stroke="url(#vault-bevel)" strokeWidth="10.4"/>
            <circle r={r-.7} stroke="url(#vault-well)" strokeWidth="8.8"/>
            <circle r={r} stroke="url(#vault-rim)" strokeWidth="7.1"/>
          </g>
        </g>)}
        <circle r="26" fill="url(#vault-well)"/>
        <circle r="23" fill="#373631"/>
      </g>
    </svg>
    <div className="vault-core">
      <svg viewBox="0 0 42 42"><path d="M18 21a7 7 0 1 1 6 0l2 11H16Z" fill="#403f3a"/></svg>
      <svg viewBox="0 0 42 42"><path d="m11 21 7 7 14-15" fill="none" stroke="#008952" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"/></svg>
    </div>
  </div>
}

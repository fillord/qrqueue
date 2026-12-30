import { useEffect, useRef } from 'react'

export interface BarChartDatum {
  label: string
  value: number
}

/**
 * Plain <canvas> bar chart — no charting library, matches "не добавлять
 * новых зависимостей без необходимости". Redraws on every prop change and
 * on resize (canvas has no intrinsic responsiveness of its own).
 */
export default function BarChart({ data, height = 160 }: { data: BarChartDatum[]; height?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    function draw() {
      const ctx = canvas!.getContext('2d')
      if (!ctx) return

      const dpr = window.devicePixelRatio || 1
      const width = canvas!.clientWidth || 1
      canvas!.width = width * dpr
      canvas!.height = height * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)

      const styles = getComputedStyle(canvas!)
      const barColor = styles.getPropertyValue('--ob-accent').trim() || '#2563eb'
      const textColor = styles.getPropertyValue('--color-muted').trim() || '#666'

      const max = Math.max(1, ...data.map((d) => d.value))
      const bottomPadding = 24
      const plotHeight = height - bottomPadding - 20
      const barWidth = width / Math.max(1, data.length)
      const labelEvery = data.length > 16 ? 3 : 1

      ctx.font = '12px system-ui'
      ctx.textAlign = 'center'

      data.forEach((d, i) => {
        const barHeight = (plotHeight * d.value) / max
        const x = (i + 0.5) * barWidth
        const y = height - bottomPadding - barHeight
        const w = Math.max(1, Math.min(38, barWidth * 0.68))
        if (d.value > 0) {
          ctx.fillStyle = barColor
          ctx.beginPath()
          if (ctx.roundRect) ctx.roundRect(x - w / 2, y, w, barHeight, [4, 4, 0, 0])
          else ctx.rect(x - w / 2, y, w, barHeight)
          ctx.fill()
          ctx.fillStyle = '#27272a'
          ctx.fillText(String(d.value), x, y - 6, Math.max(1, barWidth - 1))
        }

        if (i % labelEvery === 0) {
          ctx.fillStyle = textColor
          ctx.fillText(d.label, Math.max(9, x), height - 5)
        }
      })
    }

    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [data, height])

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={data.map((d) => d.label + ' — ' + d.value).join(', ')}
      className="bar-chart"
      style={{ height }}
    />
  )
}

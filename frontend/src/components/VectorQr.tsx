import QRCode from 'qrcode'
import { useMemo } from 'react'

export default function VectorQr({ url }: { url: string }) {
  const { size, path } = useMemo(() => {
    const { modules } = QRCode.create(url, { errorCorrectionLevel: 'L' })
    const rows = []
    for (let y = 0; y < modules.size; y++) {
      for (let x = 0; x < modules.size; x++) {
        if (modules.get(y, x)) rows.push(`M${x + 4} ${y + 4}h1v1h-1z`)
      }
    }
    return { size: modules.size + 8, path: rows.join('') }
  }, [url])
  return <svg viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges">
    <path d={path} fill="#000" />
  </svg>
}

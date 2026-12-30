import { useLayoutEffect, type CSSProperties } from 'react'
import { useOutletContext } from 'react-router-dom'
import type { Branding } from '../api/types'

export type PageBrand = Branding & { organization_name?: string }

export function brandStyle(brand?: Branding | null): CSSProperties | undefined {
  const color = brand?.brand_color
  return color && /^#[0-9a-f]{6}$/i.test(color) ? ({ '--ob-accent': color } as CSSProperties) : undefined
}

// Let the shared header follow REST/WS data without leaking branding to the next route.
export function usePageBrand(brand?: PageBrand | null) {
  const setBrand = useOutletContext<((brand: PageBrand | null) => void) | null>()
  const { brand_color, logo_url, organization_name } = brand ?? {}
  const loaded = !!brand
  useLayoutEffect(() => {
    if (!loaded || !setBrand) return
    setBrand({ brand_color, logo_url, organization_name })
    return () => setBrand(null)
  }, [loaded, setBrand, brand_color, logo_url, organization_name])
}

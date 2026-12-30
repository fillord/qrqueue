export default function QueueMark({ logo }: { logo?: string | null }) {
  return logo ? (
    <img className="ob-logo" src={logo} alt="" />
  ) : (
    <svg className="ob-mark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="2" y="3" width="20" height="4" rx="2" opacity="1.0" />
      <rect x="2" y="10" width="15" height="4" rx="2" opacity="0.7" />
      <rect x="2" y="17" width="10" height="4" rx="2" opacity="0.4" />
    </svg>
  )
}

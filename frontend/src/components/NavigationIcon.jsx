const shapes = {
  explore: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zm-5-4-2.5 5.5L8 16l2.5-5.5L16 8Z',
  following: 'M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2m18 0v-2a4 4 0 0 0-3-4M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Zm4-3a3.5 3.5 0 0 1 0 7',
  saved: 'M6 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4-6 4z',
  settings: 'M4 7h16M4 17h16M8 4v6m8 4v6',
  image: 'M4 4h16v16H4zM8 9h.01M4 17l5-4 4 3 3-3 4 4',
  video: 'M3 6h12v12H3zM15 10l6-3v10l-6-3',
  feeling: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 10h.01M16 10h.01M8 14c2 3 6 3 8 0',
  heart: 'M12 20S3 15 3 8a4 4 0 0 1 9-2 4 4 0 0 1 9 2c0 7-9 12-9 12Z',
  comment: 'M21 11a8 8 0 0 1-8 8H4l2-4a8 8 0 1 1 15-4Z',
  share: 'M12 14V3m-4 4 4-4 4 4M5 11v9h14v-9',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z',
  moon: 'M20 15a8 8 0 0 1-11-11 8 8 0 1 0 11 11Z',
  feed: 'M3 11 12 4l9 7v8a1 1 0 0 1-1 1h-5v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5H4a1 1 0 0 1-1-1z',
  messages: 'M20 5H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h4l4 3v-3h8a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1zM7 9h10M7 13h7',
  people: 'M15.6 15.6 21 21M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0z',
  notifications: 'M18 8a6 6 0 0 0-12 0c0 6-3 6-3 8h18c0-2-3-2-3-8ZM10 20a2 2 0 0 0 4 0',
  profile: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 20a8 5 0 0 1 16 0',
}

export default function NavigationIcon({ name, label }) {
  return (
    <>
      <svg
        aria-hidden="true"
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={shapes[name]} />
      </svg>
      {label && <span className="g-nav-tooltip" aria-hidden="true">{label}</span>}
    </>
  )
}
